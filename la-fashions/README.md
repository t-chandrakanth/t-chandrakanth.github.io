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

The first person to sign in becomes the owner. Staff create their own login and wait
for the owner to approve them in More > Settings and staff.

| | Owner | Staff |
|---|---|---|
| Bill customers, add and edit customers | yes | yes |
| See stock and selling prices | yes | yes |
| Add or edit items, delete bills | yes | no |
| Purchases, suppliers, settings, export | yes | no |

Purchases and suppliers are blocked for staff by `firestore.rules`. Buying price and
profit are hidden from staff on screen only: they are stored on the same records staff
need for billing, so the rules cannot hide them.

## Connect it to Firebase

1. Firebase console > project > **Add app** > Web. Copy the `firebaseConfig` object
   into `public/firebase-config.js` in place of `null`.
2. **Authentication** > Sign-in method: enable **Email/Password** and **Google**.
3. **Firestore Database** > Create database > location `asia-south1 (Mumbai)` >
   production mode.
4. Deploy from this folder on a computer with Node.js:

   ```bash
   npm install -g firebase-tools
   ```
   ```bash
   firebase login
   ```
   ```bash
   firebase deploy --project <your-project-id>
   ```

   This publishes the app and the security rules. The app is then at
   `https://<your-project-id>.web.app`.
5. Open that address and sign in first, before sharing it with staff, so that you
   become the owner.

## Try it without Firebase

```bash
python3 -m http.server 8080 -d public
```

Then open http://localhost:8080.
