#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#import <fcntl.h>
#import <sys/stat.h>
#import <unistd.h>

// The desktop writes small, local JSON and PNG files. The Dock helper reads
// only regular files with the expected names and caps reads before decoding.
static NSData *ReadIconFile(NSURL *url, NSUInteger maxBytes) {
    int fd = open(url.fileSystemRepresentation, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) return nil;
    NSFileHandle *file = [[NSFileHandle alloc] initWithFileDescriptor:fd closeOnDealloc:YES];
    struct stat info;
    if (fstat(fd, &info) != 0 || !S_ISREG(info.st_mode) ||
        info.st_size <= 0 || (uint64_t)info.st_size > maxBytes) return nil;
    NSData *data = [file readDataUpToLength:maxBytes + 1 error:nil];
    return data.length <= maxBytes ? data : nil;
}

static NSImage *ReadPNG(NSURL *url, NSInteger size) {
    NSData *data = ReadIconFile(url, 4 * 1024 * 1024);
    if (!data) return nil;
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!source) return nil;

    NSImage *image = nil;
    if (CGImageSourceGetCount(source) == 1 &&
        [(__bridge NSString *)CGImageSourceGetType(source) isEqualToString:@"public.png"]) {
        NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
        if ([properties[(__bridge NSString *)kCGImagePropertyPixelWidth] integerValue] == size &&
            [properties[(__bridge NSString *)kCGImagePropertyPixelHeight] integerValue] == size) {
            CGImageRef pixels = CGImageSourceCreateImageAtIndex(source, 0, NULL);
            if (pixels) {
                image = [[NSImage alloc] initWithCGImage:pixels size:NSZeroSize];
                CGImageRelease(pixels);
            }
        }
    }
    CFRelease(source);
    return image;
}

@interface SagaxDockTile : NSObject <NSDockTilePlugIn>
@property (nonatomic, strong) NSDockTile *tile;
@property (nonatomic, strong) id terminationObserver;
+ (NSImage *)savedIconInApplicationSupport:(NSURL *)applicationSupport;
@end

@implementation SagaxDockTile

+ (NSImage *)savedIconInApplicationSupport:(NSURL *)applicationSupport {
    NSDictionary *settings = [NSBundle bundleForClass:self].infoDictionary;
    NSFileManager *files = NSFileManager.defaultManager;
    NSURL *userData = [applicationSupport URLByAppendingPathComponent:settings[@"SagaxUserDataFolder"]];
    // Match the desktop's migration precedence. In particular, clearing the
    // current icon must never bring back an icon from the old profile.
    if (![files fileExistsAtPath:userData.path]) {
        userData = [applicationSupport URLByAppendingPathComponent:settings[@"SagaxLegacyUserDataFolder"]];
    }
    NSURL *directory = [userData URLByAppendingPathComponent:settings[@"SagaxAppIconDirectory"]];
    NSData *data = ReadIconFile([directory URLByAppendingPathComponent:settings[@"SagaxAppIconManifest"]], 4096);
    if (!data) return nil;

    id manifest = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![manifest isKindOfClass:NSDictionary.class]) return nil;
    id identifier = manifest[@"id"];
    id names = manifest[@"files"];
    if (![identifier isKindOfClass:NSString.class] || ![names isKindOfClass:NSArray.class]) return nil;
    NSRange match = [identifier rangeOfString:settings[@"SagaxAppIconIdPattern"] options:NSRegularExpressionSearch];
    if (match.location != 0 || match.length != [identifier length]) return nil;

    // Use only listed PNGs, preferring the largest decodable size.
    for (NSNumber *size in settings[@"SagaxAppIconSizes"]) {
        NSString *name = [NSString stringWithFormat:@"icon-%@.png", size];
        if (![names containsObject:name]) continue;
        NSImage *image = ReadPNG([directory URLByAppendingPathComponent:name], size.integerValue);
        if (image) return image;
    }
    return nil;
}

- (void)refreshTile {
    NSURL *applicationSupport = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory
                                                                   inDomains:NSUserDomainMask].firstObject;
    NSImage *image = [SagaxDockTile savedIconInApplicationSupport:applicationSupport];
    NSImageView *view = nil;
    if (image) {
        view = [[NSImageView alloc] initWithFrame:(NSRect){NSZeroPoint, self.tile.size}];
        view.imageScaling = NSImageScaleProportionallyUpOrDown;
        view.image = image;
    }
    self.tile.contentView = view;
    [self.tile display];
}

- (void)stopObservingTermination {
    if (!self.terminationObserver) return;
    [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self.terminationObserver];
    self.terminationObserver = nil;
}

- (void)setDockTile:(NSDockTile *)dockTile {
    [self stopObservingTermination];
    self.tile = dockTile;
    if (!dockTile) return;

    // The Dock can keep the same plugin loaded while the app runs. Read the
    // saved choice again when Electron hands the tile back on termination.
    NSURL *plugin = [NSBundle bundleForClass:self.class].bundleURL;
    NSURL *app = plugin.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent;
    NSString *appPath = app.URLByResolvingSymlinksInPath.path;
    NSString *appID = [NSBundle bundleWithURL:app].bundleIdentifier;
    __weak SagaxDockTile *weakSelf = self;
    self.terminationObserver = [NSWorkspace.sharedWorkspace.notificationCenter
        addObserverForName:NSWorkspaceDidTerminateApplicationNotification
        object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *notification) {
            NSRunningApplication *terminated = notification.userInfo[NSWorkspaceApplicationKey];
            NSString *terminatedPath = terminated.bundleURL.URLByResolvingSymlinksInPath.path;
            BOOL matches = terminatedPath ? [terminatedPath isEqualToString:appPath]
                                          : [terminated.bundleIdentifier isEqualToString:appID];
            if (matches) [weakSelf refreshTile];
        }];
    [self refreshTile];
}

- (void)dealloc {
    [self stopObservingTermination];
}

@end
