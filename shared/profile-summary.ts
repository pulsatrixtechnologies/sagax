// The figures behind the "My profile" sections (#6132), as the server answers them and the apps read them:
//
//   GET /api/me/profile-summary
//
// memory counts this server's own memory the person may list (`notes` accepted, `proposals` waiting for a yes).
// `pinned` is always null: pins are kept in the app, never on the server. `computers` is null on a server linked to
// an organization (its computers are listed by the Remote sessions routes); without one it lists the person's own
// computers and paired phones, by name and last seen time only.
export const PROFILE_SUMMARY_PATH = "/api/me/profile-summary";

export interface ProfileSummaryDevice {
  name: string;
  kind: "computer" | "phone";
  lastSeenAt: number;
}

export interface ProfileSummary {
  memory: { notes: number; proposals: number; pinned: null };
  computers: null | { devices: ProfileSummaryDevice[] };
}
