export type Faq = {
  question: string;
  answer: string;
};

/**
 * Public answers checked against the middleware app (December 2026).
 * Do not add a FAQPage JSON-LD block from this list.
 */
export const FAQS: Faq[] = [
  {
    question: "Is there a service that remembers birthdays and helps with gift ideas?",
    answer:
      "Yes. Unwrapt is a personal gifting concierge from KinGira LLC. You save the people and dates you care about. Thea, the assistant, suggests a gift and links you to a store such as Amazon. Unwrapt does not buy or ship the gift for you.",
  },
  {
    question: "How much does Unwrapt cost?",
    answer:
      "Unwrapt VIP is $4.99 per month on the web. That charge is the membership, not a gift. The iOS app shows Apple's price before you subscribe, and that price can differ from the web price. You pay the store separately if you decide to buy a gift.",
  },
  {
    question: "Do you deliver gifts?",
    answer:
      "No. The current app does not hold a balance, check out, or ship gifts. Thea shows ideas and opens the store. You complete any purchase there.",
  },
  {
    question: "Do I approve a purchase inside Unwrapt?",
    answer:
      "There is nothing to approve for payment inside Unwrapt. Thea can remind you and suggest a gift. Buying it happens on the store's site or app, with that store.",
  },
  {
    question: "What does Thea actually do?",
    answer:
      "Thea keeps the occasions you save and suggests gifts. A suggestion can be unavailable or not quite right, and you can skip it. She does not place an order.",
  },
  {
    question: "Can I use Unwrapt without a paid membership?",
    answer:
      "You can sign in and introduce people during setup. The home screen opens after you subscribe to VIP. There is not a separate free plan that keeps that home screen available. Older pages that describe a free plan for three recipients, or a $24.99 price, do not match the membership in the app today.",
  },
  {
    question: "Can I cancel VIP?",
    answer:
      "You can cancel a web subscription from Settings. Cancellation takes effect at the end of the current billing period. If you subscribed in the iOS app, Apple bills it and you manage or cancel it with your Apple ID.",
  },
  {
    question: "Do you read my calendar or contacts?",
    answer:
      "Only if you choose that option. You can type dates in yourself. If you connect Google Calendar, access is read-only. On iPhone, contacts or Apple Calendar can be read on your device; only the names and dates you choose to save are stored. The app can also schedule an on-device reminder the day before an occasion if you allow notifications.",
  },
  {
    question: "How do I reach a person?",
    answer:
      "Email support@unwrapt.io. That is the support address for KinGira LLC.",
  },
];
