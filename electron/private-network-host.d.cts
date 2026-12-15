/** A host as Chromium reads one: lower case, no brackets on an IPv6 address, no trailing dot. */
export declare function bareHost(host: unknown): string;
/** Loopback: `localhost`, `*.localhost`, `::1`, 127/8. */
export declare function isLoopbackHost(host: unknown): boolean;
/** Loopback, RFC 1918, 100.64/10, link-local, their IPv6 equivalents, `*.ts.net`, `*.local`, `*.home.arpa`, or a name with no dot. */
export declare function isPrivateNetworkHost(host: unknown): boolean;
