# MEALO Firestore Security Specification (Phase 0)

## 1. Data Invariants

1. **Verified Identity**: All application reads and writes require `request.auth != null` and `request.auth.token.email_verified == true`.
2. **No Self-Assigned Privileges**: A user creating `/users/{userId}` may only assign `role: "student"` unless their verified token email matches the bootstrapped admin (`adityatripathi240815@acropolis.in`). Only an admin may change another user's `role`.
3. **PII Isolation**: `/users/{userId}` contains `email` and `campus_id`; `get` is restricted to `isOwner(userId) || isAdmin()`, and `list` is restricted to `isAdmin()`.
4. **Menu Integrity & Tiered Updates**: Only admins may create/delete menu items or edit prices/names/categories/images. Staff may update **only** `is_available` and `updatedAt` on active menu items.
5. **Order Ownership, Atomicity & Terminal Locking**:
   - Online orders must set `user_id == request.auth.uid`, `order_type == "online"`, `status == "received"`, `item_count >= 1`, and atomically batch-write matching `/orders/{orderId}/items/{lineId}` docs validated against existing `/menu_items/{itemId}`.
   - Walk-in orders (`order_type == "walk_in"`, `user_id == "walk_in"`) may only be created by `isStaff() || isAdmin()`.
   - Students may only transition their own order from `"received"` to `"cancelled"`.
   - Staff may only transition orders forward (`received -> preparing -> ready -> collected`) or cancel active orders (`received | preparing | ready -> cancelled`).
   - Orders in terminal states (`collected`, `cancelled`) are locked against non-admin updates.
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
7. **Order Identity Spoofing** (`/orders/{orderId}` create): Student A sets `"user_id": "studentB"` or `"order_type": "walk_in"`. -> **DENIED**.
8. **Order State Skipping** (`/orders/{orderId}` update): Student marks their own `"received"` order as `"collected"` or `"ready"`. -> **DENIED**.
9. **Terminal State Re-opening** (`/orders/{orderId}` update): Staff tries to move a `"cancelled"` or `"collected"` order back to `"preparing"`. -> **DENIED**.
10. **Staff Price Tampering** (`/menu_items/{itemId}` update): Staff sends `{ "is_available": false, "price": 1 }` to alter price while toggling sold-out. -> **DENIED**.
11. **Resource Exhaustion / ID Poisoning** (`/orders/{1500_char_id}` create or 2000-char `customer_name`): Oversized ID or unbounded string. -> **DENIED**.
12. **Orphaned Waste Log** (`/waste_records/{wasteId}` create): Staff logs waste referencing non-existent `item_id: "fake_item"` or `quantity: 9999`. -> **DENIED**.
