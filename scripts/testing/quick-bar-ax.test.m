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
    if (scenario == 6) return @{@"AXRole":@"AXTextArea", @"AXParent":app, @"AXWindow":@{@"AXRole":@"AXWindow"}};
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
@property (readonly) NSImage *icon;
@end
@implementation FakeApp
+ (instancetype)runningApplicationWithProcessIdentifier:(pid_t)pid { return [FakeApp new]; }
- (NSString *)localizedName { return @"Example"; }
- (NSImage *)icon {
    return [NSImage imageWithSize:NSMakeSize(16, 16) flipped:NO drawingHandler:^BOOL(NSRect rect) {
        [NSColor.systemBlueColor setFill];
        NSRectFill(rect);
        return YES;
    }];
}
@end

#define NSRunningApplication FakeApp
#define AXIsProcessTrusted() true
#define IsSecureEventInputEnabled() false
#define AXUIElementCreateSystemWide() CFBridgingRetain(@{})
#define AXUIElementCopyAttributeValue fakeAttribute
// What a press at the point would reach, front to back (the system's own answer), every window
// on screen for a reader that would walk them itself, and the app each hit was asked of.
static NSArray *reach;
static NSArray *onScreen;
static int asked;
static int silent;
static NSPoint pressed;
static CGPoint hitAt;
static NSDictionary *window(int pid, int layer) {
    return @{@"kCGWindowOwnerPID":@(pid), @"kCGWindowLayer":@(layer), @"kCGWindowAlpha":@1,
             @"kCGWindowBounds":CFBridgingRelease(CGRectCreateDictionaryRepresentation(CGRectMake(0, 0, 800, 600)))};
}
@interface FakeWindows : NSObject
+ (NSInteger)windowNumberAtPoint:(NSPoint)point belowWindowWithWindowNumber:(NSInteger)below;
@end
@implementation FakeWindows
+ (NSInteger)windowNumberAtPoint:(NSPoint)point belowWindowWithWindowNumber:(NSInteger)below {
    pressed = point;
    return below < (NSInteger)reach.count ? below + 1 : 0;
}
@end
static CFArrayRef fakeWindows(CGWindowListOption options, CGWindowID number) {
    if (!(options & kCGWindowListOptionIncludingWindow)) return (CFArrayRef)CFBridgingRetain(onScreen);
    return (CFArrayRef)CFBridgingRetain(number >= 1 && number <= reach.count ? @[reach[number - 1]] : @[]);
}
static AXError fakeHit(AXUIElementRef app, float x, float y, AXUIElementRef *out) {
    asked = [((__bridge NSDictionary *)app)[@"pid"] intValue];
    hitAt = CGPointMake(x, y);
    if (asked == silent) return kAXErrorCannotComplete;
    *out = (AXUIElementRef)CFBridgingRetain(target());
    return kAXErrorSuccess;
}
#define NSWindow FakeWindows
#define CGMainDisplayID() 0
#define CGDisplayBounds(display) CGRectMake(0, 0, 800, 600)
#define CGWindowListCopyWindowInfo fakeWindows
#define AXUIElementCreateApplication(pid) ((AXUIElementRef)CFBridgingRetain(@{@"pid":@(pid)}))
#define AXUIElementCopyElementAtPosition fakeHit
#define AXUIElementGetPid(element,out) (*(out) = -1, kAXErrorSuccess)
#include "../../electron/quick-bar-ax.m"

int main(void) {
    @autoreleasepool {
        int own = NSProcessInfo.processInfo.processIdentifier;
        // This app's overlay is in front of everything and takes the press: the hit goes to the
        // app under it, at the same point (the system counts a press up from the bottom of the screen).
        reach = @[window(own, kCGScreenSaverWindowLevel), window(42, 0), window(43, 0)];
        onScreen = reach;
        if (![inspect(@"hover", 5, 100)[@"frame"][@"width"] isEqual:@30] || asked != 42) return 7;
        if (pressed.x != 5 || pressed.y != 500 || hitAt.x != 5 || hitAt.y != 100) return 10;
        // A real window of this app in front is never looked through.
        asked = 0;
        reach = @[window(own, kCGScreenSaverWindowLevel), window(own, 0), window(42, 0)];
        if (inspect(@"hover", 0, 0) || inspect(@"element", 0, 0) || asked) return 8;
        // A surface the system keeps over the whole screen lets the pointer through, and its app
        // answers a hit with something of its own: only the system's rule for a press says which
        // window is under the pointer, never a walk of the windows on screen.
        reach = @[window(own, kCGScreenSaverWindowLevel), window(42, 0)];
        onScreen = @[window(own, kCGScreenSaverWindowLevel), window(77, 21), window(42, 0)];
        if (![inspect(@"element", 0, 0)[@"app"] isEqual:@"Example"] || asked != 42) return 9;
        // An app that cannot answer hides what is behind its window, and nothing under the point is nothing.
        silent = 44;
        reach = @[window(own, kCGScreenSaverWindowLevel), window(44, 0), window(42, 0)];
        if (inspect(@"hover", 0, 0) || inspect(@"element", 0, 0) || asked != 44) return 11;
        reach = @[window(own, kCGScreenSaverWindowLevel)];
        asked = 0;
        if (inspect(@"hover", 0, 0) || asked) return 12;
        reach = @[window(own, kCGScreenSaverWindowLevel), window(42, 0)];
        reads = 0;
        for (scenario = 1; scenario <= 4; scenario++) {
            if (inspect(@"element", 0, 0) || inspect(@"selection", 0, 0) || inspect(@"source", 0, 0) || reads) return 1;
        }
        scenario = 5;
        if ([inspect(@"element", 0, 0)[@"text"] length]) return 2;
        scenario = 0;
        reads = 0;
        if (![inspect(@"hover", 0, 0)[@"frame"][@"width"] isEqual:@30] || reads) return 3;
        // The tag's read (D-20261215-017): the app's name and icon, and the element's title only, never its
        // selected text or value, after the same protected-ancestor check.
        NSDictionary *about = inspect(@"source", 0, 0);
        if (![about[@"app"] isEqual:@"Example"] || ![about[@"title"] isEqual:@"AXTitle"] || reads != 1) return 4;
        NSData *png = [[NSData alloc] initWithBase64EncodedString:about[@"icon"] ?: @"" options:0];
        NSBitmapImageRep *icon = png ? [NSBitmapImageRep imageRepWithData:png] : nil;
        if (icon.pixelsWide != 48 || icon.pixelsHigh != 48) return 13;
        reads = 0;
        NSDictionary *selection = inspect(@"selection", 0, 0);
        if (![selection[@"icon"] isEqual:about[@"icon"]]) return 15;
        if (![selection[@"text"] isEqual:@"AXSelectedText"]) return 5;
        NSDictionary *picked = inspect(@"element", 0, 0);
        if (![picked[@"title"] isEqual:@"AXTitle"]) return 6;
        if (![picked[@"icon"] isEqual:about[@"icon"]]) return 14;
        // The window it stands in is named too, when the app says it has one (#11705).
        if (about[@"window"] || picked[@"window"]) return 16;
        scenario = 6;
        if (![inspect(@"source", 0, 0)[@"window"] isEqual:@"AXTitle"] || ![inspect(@"element", 0, 0)[@"window"] isEqual:@"AXTitle"]) return 17;
    }
    return 0;
}
