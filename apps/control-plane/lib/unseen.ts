// Characters that a reader can't see, written out where the owner approves a text. Pinned by scripts/review-queue-route.selftest.ts.

/** What belongs to the writing: a joiner between two letters of a script that needs it, and the joiner and the style mark inside an emoji. */
const LETTER = `(?=[\\p{L}\\p{M}])[${"Arab Syrc Nkoo Mong Deva Beng Guru Gujr Orya Taml Telu Knda Mlym Sinh Khmr Mymr".split(" ").map((s) => `\\p{Script=${s}}`).join("")}]`;
const EMOJI = String.raw`\p{Extended_Pictographic}`;
const WRITTEN = String.raw`(?<=${LETTER})\p{Join_Control}(?=${LETTER})|(?<=${EMOJI}[\u{FE0F}\p{Emoji_Modifier}]?)\u{200D}(?=${EMOJI})|(?<=${EMOJI})\u{FE0F}|(?<=[0-9#*])\u{FE0F}(?=\u{20E3})`;
const UNSEEN = new RegExp(String.raw`${WRITTEN}|((?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}])`, "gu");
/** The text as it is stored; what a reader couldn't see is written out: [U+202E]. */
export const visible = (s: string) => s.replace(/\r\n?/g, "\n").replace(UNSEEN, (c, unseen?: string) => (unseen ? `[U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]` : c));
