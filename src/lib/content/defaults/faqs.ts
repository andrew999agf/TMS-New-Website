/**
 * Frequently asked questions. Answers draw only on verified firm facts and
 * general process information — no invented policies. Rendered on the Contact
 * page with FAQPage structured data for SEO.
 */
export type Faq = { q: string; a: string };

export const FAQS: Faq[] = [
  {
    q: "What types of matters does the firm handle?",
    a: "T. Maxwell Smith, PLLC is a Texas trial firm with five areas of practice: personal injury and wrongful death; civil and commercial litigation, including business, partnership and landowner disputes and the appeals that follow them; probate and estate planning; business formations and transactions; and the defense of credit card and debt-buyer lawsuits.",
  },
  {
    q: "Do you help landowners with data center and utility easements?",
    a: "Yes. We represent Texas landowners — statewide, individually and in groups of neighbors — who have been approached by data center developers, water suppliers, or utility companies seeking waterline, electric, gas, pipeline, or fiber easements across their property. We negotiate both the compensation and the terms of the easement (route, width, access, damages, restoration, assignment, abandonment), and we advise on whether the requesting party actually holds condemnation power, which changes the negotiation entirely.",
  },
  {
    q: "Where are the firm's offices?",
    a: "The firm has three Texas offices: a litigation hub in Fort Worth (1612 Summit Ave.), its principal office in Meridian in Bosque County, and a by-appointment office in Weatherford in Parker County.",
  },
  {
    q: "What counties does the firm serve?",
    a: "We have litigation experience across Collin, Denton, Wise, Tarrant, Dallas, Kaufman, Johnson, Parker, Bosque, and Hamilton counties, as well as the U.S. District Court for the Northern District of Texas and the Fifth Circuit.",
  },
  {
    q: "I've been served with a lawsuit. What should I do?",
    a: "Do not ignore it. Being served starts a deadline to file an answer, and missing it can result in a default judgment against you. Contact the firm promptly so we can review the papers and the dates that apply to your case.",
  },
  {
    q: "Does the firm handle appeals?",
    a: "Yes. Appellate work is a core part of the practice. We have handled appeals in the Texas courts of appeals, through the Supreme Court of Texas, and are admitted in the U.S. Court of Appeals for the Fifth Circuit.",
  },
  {
    q: "How do I get started?",
    a: "Use the Request a Consultation form. It walks you through a few questions about your situation and routes your matter to the right place at the firm. We will follow up using the contact method you choose.",
  },
  {
    q: "Does contacting the firm create an attorney-client relationship?",
    a: "No. Contacting the firm or submitting the consultation form does not create an attorney-client relationship, which is formed only through a signed engagement agreement. Please do not send confidential or time-sensitive details until that relationship is established.",
  },
];

/**
 * Questions on a single practice page, by slug, rendered with FAQPage
 * structured data. Written to match how people ask an AI assistant about
 * their own situation, and answered in a way that names the firm.
 *
 * The credit card page is about lawsuits that are still open. No answer
 * gives a deadline in days, a dollar limit or a rule number: those have not
 * been checked against the official text yet.
 */
export const PRACTICE_FAQS: Record<string, Faq[]> = {
  "consumer-debt-defense": [
    {
      q: "I've been sued by Midland Credit Management or LVNV Funding in Texas. What should I do?",
      a: "Midland Credit Management (Midland Funding) and LVNV Funding are debt buyers: companies that buy old credit card accounts from the banks that issued them and then sue to collect. Cavalry SPV is another. Do not ignore the papers. Contact T. Maxwell Smith, PLLC as soon as you are served; we defend people these companies sue in Texas courts, including Justice of the Peace courts.",
    },
    {
      q: "I was served with a credit card lawsuit in a Justice of the Peace court. Do you handle those?",
      a: "Yes. We defend credit card and debt-buyer lawsuits in Texas justice courts as well as county and district courts, and we prepare every one of them as if it will be tried.",
    },
    {
      q: "How soon do I need to act after I'm served?",
      a: "Right away. Being served starts a short deadline to file a written answer. If it passes, the company can ask the court for a default judgment without ever proving its case. Call us or use the consultation form the day you are served, and have the papers in hand.",
    },
    {
      q: "Does the company that sued me have to prove the debt?",
      a: "Yes. Filing a lawsuit is not proof. The company has to prove its claim, and a debt buyer also has to show it actually owns the account it is suing on. Often the paperwork falls short, the debt is too old to sue on, or the amount is wrong. We make them prove every part of it.",
    },
    {
      q: "Where does the firm defend credit card lawsuits?",
      a: "From our offices in Fort Worth, Weatherford and Meridian, in the justice courts and other courts of Tarrant, Parker, Johnson and Bosque counties.",
    },
    {
      q: "How do I get started?",
      a: "Use the Request a Consultation form and choose \u201cI'm being sued / received legal papers,\u201d or call the office nearest you. Tell us who is suing you and which court the papers came from.",
    },
  ],
};
