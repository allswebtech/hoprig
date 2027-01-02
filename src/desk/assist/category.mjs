// What a chat is about, by rules first: words in English, Hinglish and Hindi. No model, so it costs nothing and runs on
// every new message. Where no rule fits, Tia's summary card may name one (parse.mjs). The first kind that fits wins:
// what needs care soonest comes first.
export const CATEGORIES = Object.freeze({ complaint: 'Complaint', payment: 'Payment', order: 'Order', booking: 'Booking', price: 'Price', support: 'Help' });

const WORDS = {
  complaint: ['complaint', 'complain', 'refund', 'broken', 'damaged', 'defective', 'wrong item', 'not received', 'worst', 'cheated', 'fraud', 'money back', 'kharab', 'toota', 'tuta', 'galat', 'shikayat', 'paise wapas', 'paisa wapas', 'nahi mila', 'शिकायत', 'खराब', 'टूटा', 'गलत', 'वापस'],
  payment: ['payment', 'paid', 'invoice', 'receipt', 'upi', 'transaction', 'bill', 'paisa bhej', 'paise bhej', 'pay kar', 'भुगतान', 'बिल', 'रसीद'],
  order: ['order', 'delivery', 'deliver', 'parcel', 'courier', 'shipment', 'tracking', 'dispatch', 'kab aayega', 'kab milega', 'ऑर्डर', 'डिलीवरी', 'पार्सल'],
  booking: ['booking', 'book', 'appointment', 'reservation', 'reserve', 'schedule', 'slot', 'बुकिंग', 'अपॉइंटमेंट'],
  price: ['price', 'rate', 'rates', 'cost', 'quote', 'quotation', 'how much', 'charges', 'discount', 'kitne', 'kitna', 'daam', 'kimat', 'keemat', 'कीमत', 'दाम', 'रेट', 'कितने', 'कितना'],
  support: ['help', 'support', 'problem', 'issue', 'not working', 'how to', 'how do i', 'madad', 'dikkat', 'samasya', 'chal nahi', 'nahi chal', 'मदद', 'दिक्कत', 'समस्या'],
};
const wordsOf = (s) => ` ${String(s ?? '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).join(' ')} `;

/** → a key of CATEGORIES, or null when no rule fits. */
export function categoryOf(text) {
  const t = wordsOf(text);
  if (t.length < 3) return null;
  return Object.keys(CATEGORIES).find((k) => WORDS[k].some((w) => t.includes(` ${w} `))) ?? null;
}
