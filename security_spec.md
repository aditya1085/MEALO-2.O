# MEALO Firestore Security Specification (Phase 0)

## 1. Data Invariants

1. **Verified Identity**: All application reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
2. **No Self-Assigned Privileges & Staff Login ID Verification**: A user creating `/users/{userId}` may only assign `role: "student"`, `role: "waste_collector"`, or `role: "staff"` (with mandatory `campus_id` Staff Login ID, `staff_verified: false`, `verification_status: "pending"`), unless their verified token email matches a bootstrapped admin (`adityatripathi8989@gmail.com`, `adityatripathi240815@acropolis.in`). Staff operational access (`isStaff()`) requires `staff_verified == true` approved by an admin. Only an admin may verify staff or change another user's `role`.
3. **PII Isolation**: `/users/{userId}` contains `email` and `campus_id`; `get` is restricted to `isOwner(userId) || isAdmin()`, and `list` is restricted to `isAdmin()`.
4. **Menu Integrity & Tiered Updates**: Only admins may create/delete menu items or edit prices/names/categories/images. Verified staff may update **only** `is_available`, `out_of_stock`, and `updatedAt` on active menu items.
5. **Order Ownership, Compulsory WhatsApp, Payment Gate, Atomicity & Terminal Locking**:
   - Online orders must set `user_id == request.auth.uid`, `order_type == "online"`, compulsory E.164 `notify_whatsapp` (`^\+[1-9]\d{7,14}$`), `status == "pending_payment"`, `payment_status == "pending"`, `payment_ref == ""`, valid `payment_method`, `item_count >= 1`, and atomically batch-write matching `/orders/{orderId}/items/{lineId}` docs validated against existing `/menu_items/{itemId}`.
   - Walk-in orders (`order_type == "walk_in"`, `user_id == "walk_in"`) may only be created by verified `isStaff()` and may start as either `pending_payment` (`payment_status == "pending"`) or `received` (`payment_status == "paid"` with non-empty `payment_ref`).
   - Students may confirm payment on their own `pending_payment` order only via online payment methods (`upi`, `card`, `campus_wallet`) with a valid `payment_ref` (4–64 chars), transitioning `pending_payment -> received` and `pending -> paid`. Students cannot self-confirm `cash_counter` orders.
   - Students may only cancel their own order while in `"pending_payment"` or `"received"`.
   - Verified `isStaff()` exclusively handles counter/kitchen order transitions: confirm payment (`pending_payment -> received`, `payment_status: "paid"`), cancel active orders, or advance confirmed/paid orders forward (`received -> preparing -> ready -> collected`). Staff cannot start preparing an unpaid `pending_payment` order. Admin has read-only access to orders for analytics, Sheets sync, and receipts.
   - Orders in terminal states (`collected`, `cancelled`) are locked against updates.
6. **Waste Referential Integrity**: `/waste_records/{wasteId}` requires `isStaff() || isAdmin()`, `logged_by == request.auth.uid`, valid `reason`, integer `quantity` in `1..500`, and `exists(/databases/$(database)/documents/menu_items/$(incoming().item_id))`.
7. **Temporal & Length Bounds**: All `createdAt`/`updatedAt` timestamps must equal `request.time`; all IDs match `^[a-zA-Z0-9_-]+$` (`<= 128` chars); all strings enforce strict `size()` limits.

---

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Privilege Escalation on Signup** (`/users/{uid}` create): Student sets `{ "role": "admin" }`. -> **DENIED**.
2. **Self-Promotion Update** (`/users/{uid}` update): Student updates own doc with `{ "role": "staff" }`. -> **DENIED**.
3. **Unverified Admin Email Spoof** (`/menu_items/item1` create): Token has `email: "adityatripathi240815@acropolis.in"` but `email_verified: false`. -> **DENIED**.
4. **PII Blanket Read** (`/users/otherUser` get or `/users` list): Student attempts to read another student's profile or list users. -> **DENIED**.
5. **Shadow / Ghost Field Injection** (`/orders/{orderId}` create): Student includes extra field `"discountOverride": 100`. -> **DENIED**.
6. **Orphaned Order Without Line Items** (`/orders/{orderId}` create): Student creates order with `item_count: 1` without a matching `/orders/{orderId}/items/{lineId}` in the same atomic batch, or references non-existent `menu_items` doc. -> **DENIED**.
7. **Order Identity Spoofing / Missing WhatsApp / Payment Bypass** (`/orders/{orderId}` create): Student sets `"user_id": "studentB"`, omits `notify_whatsapp`, or tries to create with `status: "received"` / `payment_status: "paid"`. -> **DENIED**.
8. **Order State Skipping & Cash Self-Confirm** (`/orders/{orderId}` update): Student marks `"pending_payment"` as `"preparing"` or self-confirms `"cash_counter"` payment without staff. -> **DENIED**.
9. **Terminal State Re-opening & Preparing Unpaid Order** (`/orders/{orderId}` update): Staff tries to move `"cancelled"`/`"collected"` back to `"preparing"`, or tries to move `"pending_payment"` directly to `"preparing"`. -> **DENIED**.
10. **Staff Price Tampering** (`/menu_items/{itemId}` update): Staff sends `{ "is_available": false, "price": 1 }` to alter price while toggling sold-out. -> **DENIED**.
11. **Resource Exhaustion / ID Poisoning** (`/orders/{1500_char_id}` create or 2000-char `customer_name`): Oversized ID or unbounded string. -> **DENIED**.
12. **Orphaned Waste Log** (`/waste_records/{wasteId}` create): Staff logs waste referencing non-existent `item_id: "fake_item"` or `quantity: 9999`. -> **DENIED**.
