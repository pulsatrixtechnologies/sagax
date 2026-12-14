// Compile the real binding against in-memory AX objects. No desktop calls.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>

static int scenario;
static int reads;
static id target(void) {
    NSDictionary *app = @{@"AXRole":@"AXApplication"};
    if (scenario == 1) return @{@"AXRole":@"AXSecureTextField", @"AXParent":app};
    if (scenario == 2) return @{@"AXRole":@"AXStaticText", @"AXParent":
        @{@"AXRole":@"AXTextField", @"AXSubrole":@"AXSecureTextField", @"AXParent":app}};
    if (scenario == 3) return @{@"AXRole":@"AXPasswordField", @"AXParent":app};
    if (scenario == 4) return @{@"AXRole":@"AXTextField"};
    return @{@"AXRole":@"AXTextArea", @"AXParent":app};
}

static AXError fakeAttribute(AXUIElementRef ref, CFStringRef key, CFTypeRef *out) {
    NSString *name = (__bridge NSString *)key;
    id value = ((__bridge NSDictionary *)ref)[name];
    if ([name isEqual:@"AXValue"]) abort();
    if ([name isEqual:@"AXSelectedText"] || [name isEqual:@"AXTitle"]) {
        reads++;
        if (scenario != 5) value = name;
    }
    if ([name isEqual:@"AXFocusedApplication"]) value = @{@"AXFocusedUIElement":target()};
    CGPoint point = {10, 20};
    CGSize size = {30, 40};
    if ([name isEqual:@"AXPosition"]) value = CFBridgingRelease(AXValueCreate(kAXValueCGPointType, &point));
    if ([name isEqual:@"AXSize"]) value = CFBridgingRelease(AXValueCreate(kAXValueCGSizeType, &size));
    *out = CFBridgingRetain(value);
    return value ? kAXErrorSuccess : kAXErrorAttributeUnsupported;
}

@interface FakeApp : NSObject
+ (instancetype)runningApplicationWithProcessIdentifier:(pid_t)pid;
@property (readonly) NSString *localizedName;
@end
@implementation FakeApp
+ (instancetype)runningApplicationWithProcessIdentifier:(pid_t)pid { return [FakeApp new]; }
- (NSString *)localizedName { return @"Example"; }
@end

#define NSRunningApplication FakeApp
#define AXIsProcessTrusted() true
#define IsSecureEventInputEnabled() false
#define AXUIElementCreateSystemWide() CFBridgingRetain(@{})
#define AXUIElementCopyAttributeValue fakeAttribute
// The windows under the point, front to back, and the app each hit was asked of.
static NSArray *onScreen;
static int asked;
static NSDictionary *window(int pid, int layer, CGRect bounds) {
    return @{@"kCGWindowOwnerPID":@(pid), @"kCGWindowLayer":@(layer), @"kCGWindowAlpha":@1,
             @"kCGWindowBounds":CFBridgingRelease(CGRectCreateDictionaryRepresentation(bounds))};
}
static AXError fakeHit(AXUIElementRef app, float x, float y, AXUIElementRef *out) {
    asked = [((__bridge NSDictionary *)app)[@"pid"] intValue];
    *out = (AXUIElementRef)CFBridgingRetain(target());
    return kAXErrorSuccess;
}
#define CGWindowListCopyWindowInfo(options,relative) ((CFArrayRef)CFBridgingRetain(onScreen))
#define AXUIElementCreateApplication(pid) ((AXUIElementRef)CFBridgingRetain(@{@"pid":@(pid)}))
#define AXUIElementCopyElementAtPosition fakeHit
#define AXUIElementGetPid(element,out) (*(out) = -1, kAXErrorSuccess)
#include "../../electron/quick-bar-ax.m"

int main(void) {
    @autoreleasepool {
        int own = NSProcessInfo.processInfo.processIdentifier;
        CGRect screen = {{0, 0}, {800, 600}};
        // This app's overlay is in front of everything: the hit goes to the app under it,
        // past a window that is not under the point.
        onScreen = @[window(own, kCGScreenSaverWindowLevel, screen), window(41, 0, CGRectMake(300, 300, 50, 50)),
                    window(42, 0, screen), window(43, 0, screen)];
        if (![inspect(@"hover", 0, 0)[@"frame"][@"width"] isEqual:@30] || asked != 42) return 7;
        // A real window of this app in front is never looked through.
        asked = 0;
        onScreen = @[window(own, kCGScreenSaverWindowLevel, screen), window(own, 0, screen), window(42, 0, screen)];
        if (inspect(@"hover", 0, 0) || inspect(@"element", 0, 0) || asked) return 8;
        onScreen = @[window(own, kCGScreenSaverWindowLevel, screen), window(42, 0, screen)];
        for (scenario = 1; scenario <= 4; scenario++) {
            if (inspect(@"element", 0, 0) || inspect(@"selection", 0, 0) || reads) return 1;
        }
        scenario = 5;
        if ([inspect(@"element", 0, 0)[@"text"] length]) return 2;
        scenario = 0;
        reads = 0;
        if (![inspect(@"hover", 0, 0)[@"frame"][@"width"] isEqual:@30] || reads) return 3;
        if (![inspect(@"source", 0, 0)[@"app"] isEqual:@"Example"] || reads) return 4;
        if (![inspect(@"selection", 0, 0)[@"text"] isEqual:@"AXSelectedText"]) return 5;
        if (![inspect(@"element", 0, 0)[@"title"] isEqual:@"AXTitle"]) return 6;
    }
    return 0;
}
