/**
 * Facts about who is behind Videotron. Everything here is shown publicly, so ONLY put true statements in it.
 * Any field left empty hides its section (we never show placeholder or invented content).
 */
export const BRAND = {
  xHandle: "GabSal8",
  founderName: "",            // e.g. "Gabriel"
  founderRole: "",            // e.g. "Founder, student at McGill"
  founderStory: "",           // 2-4 honest sentences: why you built this
  founderPhotoUrl: "",        // https://... real photo
  discordInviteUrl: "",       // permanent invite link to your server
  supportEmail: "",           // a real inbox people can reach
  /** Honest answer to "where does the money come from?" Hidden until you write it. */
  fundingAnswer: "",
  /** Only show the live numbers block once there are at least this many real users. */
  minUsersForProof: 25,
} as const;
