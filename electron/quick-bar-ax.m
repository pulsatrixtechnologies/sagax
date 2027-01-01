#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include <node_api.h>

static id attribute(id element, CFStringRef key, AXError *status) {
    CFTypeRef value = NULL;
    AXError error = AXUIElementCopyAttributeValue((__bridge AXUIElementRef)element, key, &value);
    if (status) *status = error;
    return CFBridgingRelease(value);
}

static NSString *stringValue(id value) {
    return [value isKindOfClass:NSString.class] ? value : nil;
}

// A hit can be a child of a secure field. Fail closed on a broken
// ancestry chain or an unreadable subrole. Never request AXValue.
static BOOL safeTarget(id element) {
    for (int depth = 0; element && depth < 64; depth++) {
        NSString *role = stringValue(attribute(element, kAXRoleAttribute, NULL));
        AXError error;
        id sub = attribute(element, kAXSubroleAttribute, &error);
        if (!role.length || (error != kAXErrorSuccess && error != kAXErrorAttributeUnsupported &&
                             error != kAXErrorNoValue)) return NO;
        if (sub && !stringValue(sub)) return NO;
        for (NSString *name in @[role, sub ?: @""]) {
            if ([name localizedCaseInsensitiveContainsString:@"secure"] ||
                [name localizedCaseInsensitiveContainsString:@"password"]) return NO;
        }
        if ([role isEqualToString:@"AXApplication"]) return YES;
        element = attribute(element, kAXParentAttribute, NULL);
    }
    return NO;
}

static NSDictionary *geometry(id element) {
    NSString *role = stringValue(attribute(element, kAXRoleAttribute, NULL));
    id position = attribute(element, kAXPositionAttribute, NULL);
    id size = attribute(element, kAXSizeAttribute, NULL);
    CGPoint p;
    CGSize s;
    if (!role || !position || !size ||
        CFGetTypeID((__bridge CFTypeRef)position) != AXValueGetTypeID() ||
        CFGetTypeID((__bridge CFTypeRef)size) != AXValueGetTypeID() ||
        !AXValueGetValue((__bridge AXValueRef)position, kAXValueCGPointType, &p) ||
        !AXValueGetValue((__bridge AXValueRef)size, kAXValueCGSizeType, &s)) return nil;
    return @{@"role":role, @"frame":@{@"x":@(p.x), @"y":@(p.y),
                                      @"width":@(s.width), @"height":@(s.height)}};
}

// While a person picks, this app's overlay covers the screen and takes the
// pointer, so a system-wide hit would only ever name this app. Ask the system
// which window a press at this point would reach, then ask that window's app.
// The system's rule passes through the surfaces that let the pointer through
// (it keeps some over the whole screen, and their apps answer a hit with
// something of their own). A window's owner and level need no screen grant.
// A window of this app below the overlay's level is a real one: never look
// through it, nor through the window of an app that cannot answer.
static id elementUnder(double x, double y) {
    pid_t own = NSProcessInfo.processInfo.processIdentifier;
    // AppKit counts up from the bottom of the main display.
    NSPoint point = NSMakePoint(x, CGDisplayBounds(CGMainDisplayID()).size.height - y);
    NSInteger number = 0;
    for (int depth = 0; depth < 16; depth++) {
        number = [NSWindow windowNumberAtPoint:point belowWindowWithWindowNumber:number];
        if (number <= 0) return nil;
        NSArray *found = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionIncludingWindow, (CGWindowID)number));
        NSDictionary *window = found.firstObject;
        if (![window isKindOfClass:NSDictionary.class]) return nil;
        pid_t pid = [window[(__bridge NSString *)kCGWindowOwnerPID] intValue];
        if (pid <= 0) return nil;
        if (pid == own) {
            if ([window[(__bridge NSString *)kCGWindowLayer] intValue] >= kCGScreenSaverWindowLevel) continue;
            return nil;
        }
        id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
        AXUIElementRef hit = NULL;
        if (!app || AXUIElementCopyElementAtPosition((__bridge AXUIElementRef)app, x, y, &hit) != kAXErrorSuccess) return nil;
        return CFBridgingRelease(hit);
    }
    return nil;
}

// The app's own icon at 48 px (the tag draws it at 24 px on a 2x screen), as PNG in base64. Core
// Graphics only, so this runs on the read worker without AppKit drawing.
static NSString *iconData(NSRunningApplication *running) {
    NSImage *icon = running.icon;
    if (!icon) return nil;
    NSRect rect = NSMakeRect(0, 0, 48, 48);
    CGImageRef image = [icon CGImageForProposedRect:&rect context:nil hints:nil];
    if (!image) return nil;
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(NULL, 48, 48, 8, 0, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    if (!context) return nil;
    CGContextSetInterpolationQuality(context, kCGInterpolationHigh);
    CGContextDrawImage(context, CGRectMake(0, 0, 48, 48), image);
    CGImageRef scaled = CGBitmapContextCreateImage(context);
    CGContextRelease(context);
    if (!scaled) return nil;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:scaled];
    CGImageRelease(scaled);
    NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return png.length ? [png base64EncodedStringWithOptions:0] : nil;
}

// The title of the window the element stands in: what the tag names beside the app. Never a value.
static NSString *windowTitle(id element) {
    id window = attribute(element, kAXWindowAttribute, NULL);
    return window ? stringValue(attribute(window, kAXTitleAttribute, NULL)) : nil;
}

static NSDictionary *inspect(NSString *mode, double x, double y) {
    if (!AXIsProcessTrusted() || IsSecureEventInputEnabled()) return nil;
    id system = CFBridgingRelease(AXUIElementCreateSystemWide());
    if (!system) return nil;
    id element;
    if ([mode isEqualToString:@"selection"]) {
        id front = attribute(system, kAXFocusedApplicationAttribute, NULL);
        if (!front) return nil;
        element = attribute(front, kAXFocusedUIElementAttribute, NULL);
    } else {
        element = elementUnder(x, y);
    }
    if (!element || !safeTarget(element)) return nil;
    pid_t pid;
    if (AXUIElementGetPid((__bridge AXUIElementRef)element, &pid) != kAXErrorSuccess ||
        pid == NSProcessInfo.processInfo.processIdentifier) return nil;
    if ([mode isEqualToString:@"hover"]) return geometry(element);
    NSRunningApplication *running = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    NSString *app = running.localizedName;
    if (!app.length) return nil;
    if ([mode isEqualToString:@"source"]) {
        // The tag over the outline: the app's name and icon, and the element's own title, never its value.
        NSMutableDictionary *about = [@{@"app":app} mutableCopy];
        NSString *icon = iconData(running);
        if (icon) about[@"icon"] = icon;
        if (IsSecureEventInputEnabled() || !safeTarget(element)) return about;
        NSString *title = stringValue(attribute(element, kAXTitleAttribute, NULL));
        if (!title.length) title = stringValue(attribute(element, kAXDescriptionAttribute, NULL));
        if (title.length) about[@"title"] = title;
        NSString *window = windowTitle(element);
        if (window.length) about[@"window"] = window;
        return about;
    }
    NSMutableDictionary *result = [geometry(element) mutableCopy];
    if (!result || IsSecureEventInputEnabled() || !safeTarget(element)) return nil;
    result[@"app"] = app;
    // Both focused selections and clicks can arrive without a hover tag.
    NSString *icon = iconData(running);
    if (icon) result[@"icon"] = icon;
    result[@"text"] = stringValue(attribute(element, kAXSelectedTextAttribute, NULL)) ?: @"";
    if (IsSecureEventInputEnabled() || !safeTarget(element)) return nil;
    result[@"title"] = stringValue(attribute(element, kAXTitleAttribute, NULL)) ?: @"";
    NSString *window = windowTitle(element);
    if (window.length) result[@"window"] = window;
    return result;
}

static napi_value trusted(napi_env env, napi_callback_info info) {
    napi_value value;
    napi_get_boolean(env, AXIsProcessTrusted(), &value);
    return value;
}

static napi_value secure(napi_env env, napi_callback_info info) {
    napi_value value;
    napi_get_boolean(env, IsSecureEventInputEnabled(), &value);
    return value;
}

static napi_value readTarget(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        napi_value args[3], value;
        size_t count = 3;
        char name[16];
        double x, y;
        napi_get_null(env, &value);
        if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 3 ||
            napi_get_value_string_utf8(env, args[0], name, sizeof(name), NULL) != napi_ok ||
            napi_get_value_double(env, args[1], &x) != napi_ok ||
            napi_get_value_double(env, args[2], &y) != napi_ok) return value;
        NSString *mode = [NSString stringWithUTF8String:name];
        if (![@[@"hover", @"source", @"element", @"selection"] containsObject:mode]) return value;
        NSDictionary *result = inspect(mode, x, y);
        if (!result || ![NSJSONSerialization isValidJSONObject:result]) return value;
        NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
        if (data) napi_create_string_utf8(env, data.bytes, data.length, &value);
        return value;
    }
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        {.utf8name = "trusted", .method = trusted},
        {.utf8name = "secure", .method = secure},
        {.utf8name = "read", .method = readTarget},
    };
    napi_define_properties(env, exports, 3, methods);
    return exports;
}
