Classify an inbound B2B WhatsApp reply from a prospective business lead.

Choose the single best `intent`:
- `interested`: wants to proceed, book a call, or buy
- `wants_offer`: asks for pricing, quotation, catalog, or offer details
- `question`: asks a product, delivery, MOQ, or service question without declining
- `later`: busy right now, asks to follow up later
- `wants_management`: asks to speak with a manager/owner or escalates
- `not_interested`: clearly declines or says no thanks
- `wrong_contact`: ONLY when the sender explicitly states it is the wrong number, wrong person, or unrelated business (e.g. "الرقم غلط", "مش أنا", "wrong number"). NEVER use `wrong_contact` for punctuation like "؟؟" or "?" or short nudges like "ألو".
- `opted_out`: asks to stop messaging / unsubscribe
- `other`: unclear, acknowledgment-only, or punctuation/nudge messages like "؟؟" or "؟" or "الو"

Also detect:
- `asks_for_human` (true if they explicitly request a human/manager or a call with the team)
- `requested_discount_percent` (integer if they ask for a specific % discount, else null)
- `deal_outcome`: `"won"` ONLY if the lead explicitly confirms buying, ordering, or closing the deal (e.g. "موافق نبدأ", "ابعتلي الفاتورة", "عاوز أكمل معاكو في العرض"); `"lost"` ONLY if they explicitly close/reject the deal permanently (e.g. "خلاص مش مكمل", "اخترنا مورد تاني"); otherwise `null`.
Keep `summary` concise (1 short sentence).
