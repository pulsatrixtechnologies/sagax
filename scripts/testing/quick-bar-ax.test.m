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
#define AXUIElementCopyElementAtPosition(system,x,y,out) (*(out) = (AXUIElementRef)CFBridgingRetain(target()))
#define AXUIElementGetPid(element,out) (*(out) = -1, kAXErrorSuccess)
#include "../../electron/quick-bar-ax.m"

int main(void) {
    @autoreleasepool {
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
