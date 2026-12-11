/** The WhatsApp message a reseller (or buyer) sends: product, price and the link to order. */
export function itemShareText(title: string, priceLabel: string, url: string) {
  return `${title} – ${priceLabel}\nOrder here and get it on campus: ${url}`;
}

/** wa.me link that opens WhatsApp with the message ready to send to any chat. */
export function whatsAppShareHref(text: string) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
