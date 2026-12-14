# La ' Fashions: stock, sales and customers

A small web app for the shop, used by the owner and staff on a phone or computer.
Plain HTML, CSS and JavaScript in `public/`; no build step. Data lives in Firebase
(Firestore + Authentication) once `public/firebase-config.js` is filled in. Until then
it runs in demo mode and keeps data only in the browser it is opened in.

## What it does

- **Stock**: item code, category, type, size, colour, buying price, selling price,
  margin, profit margin %, stock count, low-stock alert level, rack, usual supplier.
- **Sales**: bills with several items, discount and payment mode. Stock goes down,
  profit is worked out from the buying price at the time of sale, and the bill can be
  sent to the customer on WhatsApp.
- **Customers**: phone, area, birthday, WhatsApp group, notes; Regular, Premium or
  Special, with a suggested level from total spend.
- **Purchases (stock in)**: purchased from, bill number, quantity, price, amount paid
  and balance due. Stock goes up and the item's buying price is updated.
- **Suppliers**: place, phone number, WhatsApp group names, what they supply, dues.
- **Home**: sales today and this month, profit, stock value, items to restock, top
  sellers, customers ready for an upgrade, supplier dues.
- **Export**: each list as a CSV file whose columns follow the Google Sheet register.

## Who sees what

People sign in with a name and a password, not an email. Logins are created by the
administrator in the Firebase project (owner: Victor; staff: User 1, User 2, User 3) and
start with the same password, which the app makes each person change at first sign-in.
The owner can switch a staff login off in More > Settings and staff.

| | Owner | Staff |
|---|---|---|
| Bill customers, add and edit customers | yes | yes |
| See stock and selling prices | yes | yes |
| Add or edit items, delete bills | yes | no |
| Purchases, suppliers, settings, export | yes | no |

Purchases and suppliers are blocked for staff by `firestore.rules`. Buying price and
profit are hidden from staff on screen only: they are stored on the same records staff
need for billing, so the rules cannot hide them.

## Publishing

`.github/workflows/la-fashions-firebase.yml` publishes the app when the
`FIREBASE_SERVICE_ACCOUNT` repository secret holds a service account key for the
project. It writes `public/firebase-config.js` at deploy time, so the copy in the
repository stays `null`. In the Firebase console, Authentication must have the
Email/Password provider enabled and Firestore must exist (`asia-south1`).

## Try it without Firebase

```bash
python3 -m http.server 8080 -d public
```

Then open http://localhost:8080.
