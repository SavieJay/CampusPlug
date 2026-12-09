/** Bump when the privacy notice text changes; users are asked to consent again to the new version. */
export const PRIVACY_NOTICE_VERSION = "2026-12-09";

export const SUPPORT_EMAIL = "support@campusplug.ng";
export const PRIVACY_EMAIL = "privacy@campusplug.ng";

/** Items that may never be listed. Shown on /prohibited-items and used as report reasons. */
export const PROHIBITED_ITEMS: { reason: "DRUGS" | "WEAPONS" | "COUNTERFEIT" | "EXAM_MATERIALS" | "OTHER"; title: string; examples: string }[] = [
  { reason: "DRUGS", title: "Drugs and controlled substances", examples: "Cannabis, codeine or tramadol, \"colos\", prescription-only medicines, anything sold to get high." },
  { reason: "WEAPONS", title: "Weapons", examples: "Guns, ammunition, knives sold as weapons, explosives, fireworks." },
  { reason: "COUNTERFEIT", title: "Fake or counterfeit goods", examples: "Fake designer items, cloned phones, items using another brand's name or logo without permission." },
  { reason: "EXAM_MATERIALS", title: "Exam papers and academic cheating", examples: "Leaked questions or answers, \"expo\", graded assignments or projects written for someone else." },
  { reason: "OTHER", title: "Stolen goods", examples: "Phones, laptops or anything you can't show you own." },
  { reason: "OTHER", title: "Adult content and services", examples: "Sexual content, escort services." },
  { reason: "OTHER", title: "Other illegal items", examples: "Anything illegal in Nigeria or banned by your school." },
];
