# Al Madina POS

Restaurant point-of-sale for **Al Madina, Mandi & Grill Expert**. It covers table management, billing, the waiter ordering app, the kitchen display and the owner's reports.

One computer in the shop runs the server. Every other device (the counter PC, waiters' phones, the kitchen screen) opens it in a web browser over the shop Wi-Fi, and all screens update live.

| Screen | Who uses it | What it does |
|---|---|---|
| **Tables** | Cashier, waiters | Live board of dine-in tables, family cabins and parcel slots: free / running / bill printed, running total, time since seated |
| **Order & billing** | Cashier, waiters | Menu by category with search and short codes (e.g. `CMH`), notes per dish, parcel items on dine-in tables, split bills (T4-A / T4-B), move table, send KOT, discount, GST, print bill, estimate |
| **Settle** | Cashier | Cash with change calculator, UPI, card, or split across modes; prints the bill |
| **Waiter app** | Waiters (phone) | Same order screen, phone layout; chime + message when the kitchen marks their food ready |
| **Kitchen** | Kitchen | Live KOT tickets with timers (green → amber at 10 min → red at 20 min), filter by station, Start → Ready → Served, sound, optional auto-print of KOTs |
| **Orders** | Cashier, manager | Every bill of the day with search, details, reprint |
| **Dashboard** | Owner, manager | Sales, bills, average bill vs last week, sales by hour/day, payment modes, top items, categories |
| **Reports** | Owner, manager | Daily summary, item-wise, category-wise, payment modes, waiter performance, GST, cancellations & voids, expenses, day close / cash drawer, with CSV export and print |
| **Menu** | Owner, manager | Dishes, prices, categories, kitchen station, veg/non-veg, out-of-stock switch |
| **Expenses** | Cashier, manager | Daily spending (vegetables, gas, salary…) |
| **Settings** | Owner | Bill header (address, phone, GSTIN), GST rate & inclusive/exclusive, paper width, tables & areas, staff & PINs |

## Roles

| Role | Can do |
|---|---|
| Owner (admin) | Everything |
| Manager | Billing, voids & cancellations, menu, reports, expenses |
| Cashier | Tables, billing & payments, kitchen view, orders, expenses, day close |
| Waiter | Take orders and send them to the kitchen (no payments, no voids) |
| Kitchen | Kitchen screen only |

Once something has been sent to the kitchen, only an owner or manager can void it or cancel the order, and they must give a reason. These show up in the **Cancellations & voids** report.

## First-time setup (shop computer)

**Step-by-step guide for the shop's Windows PC, with double-click install and start files: [SHOP-SETUP.md](SHOP-SETUP.md).** The steps below are the same thing done by hand, on any OS.

The POS needs a long-running server with a local database. It does not run on static or serverless hosts such as Vercel or Netlify: there, the screens load but every login fails.

1. Install **Node.js 20 or newer** from <https://nodejs.org> (LTS).
2. Copy this folder to the computer, open a terminal in it and run:
   ```bash
   npm install
   ```
   ```bash
   npm --prefix client install
   ```
   ```bash
   npm run build
   ```
3. Start the POS:
   ```bash
   npm start
   ```
   The terminal prints two addresses: one for this computer (`http://localhost:3000`) and one for phones on the same Wi-Fi (e.g. `http://192.168.1.20:3000`). Give the computer a fixed IP address in the Wi-Fi router so the phone address never changes.
4. Log in as **Owner** and go to **Settings**:
   - Fill in the address, phone and GSTIN, and check the GST rate.
   - Set the real tables, then change every PIN under **Staff**.

### Default logins (change these on day one)

| User | PIN |
|---|---|
| Owner | 1234 |
| Cashier | 1111 |
| Waiter 1 | 2222 |
| Kitchen | 3333 |

The starter menu uses **placeholder prices**. Update them under **Menu** before going live.

## Printing (thermal printer)

- Bills and KOTs print through the browser at 80 mm (or 58 mm, set in Settings).
- On the billing computer, make the thermal printer the default printer. In the first print dialog, set **Margins: None** and turn off **Headers and footers**.
- To skip the print dialog completely, start Chrome with `--kiosk-printing` (add it to the Chrome shortcut's target).
- **KOTs:** on the device connected to the kitchen printer, open **Kitchen** and tick **Auto-print KOTs here**. Every new KOT then prints there automatically.

## Backups

All data is in one file: `data/almadina.db`. While the POS runs it saves a copy every hour to `data/backups/almadina-YYYY-MM-DD.db` (one file per day, last 30 days kept). **Settings → Backups** shows them and has **Back up now** and **Download a copy**.

For an off-site copy, point the backups at a Google Drive for desktop folder. Either put the folder path in a `backup-folder.txt` file in the POS folder (read by `windows/Start POS.bat`), or set `BACKUP_DIR`. To restore, stop the POS, replace `data/almadina.db` with a backup file and start again.

## Demo data

To show the system with a week of sample sales on a **fresh** database:

```bash
npm run seed:demo
```

It refuses to run if real bills already exist. To start clean, stop the POS and delete the `data` folder. The demo data includes sample expenses too.

## Development

```bash
npm install && npm --prefix client install
```
```bash
npm run dev
```
```bash
npm test
```

`npm run dev` starts the API on port 3000 with auto-reload, and the Vite dev server on port 5173, which proxies `/api` and the live socket to the API. `npm test` runs the server tests: bill maths, GST, discounts, the full table → KOT → split → settle flow, permissions and cancellation rules.

```
server/
  index.js      HTTP + Socket.IO server (live updates)
  app.js        REST API and role checks
  orders.js     tables, orders, KOTs, split bills, totals, payments
  reports.js    dashboard & reports
  db.js         SQLite schema + starter data (tables, menu, staff)
  auth.js       PIN login, sessions, roles
  demo.js       sample data generator
  backup.js     hourly backups
  tests/        node:test suites
client/         React (Vite) web app used on every device
windows/        double-click install / start / auto-start files for the shop PC
```

Settings you can change with environment variables: `PORT` (default 3000), `DATA_DIR` (default `./data`), `DB_FILE`, `BACKUP_DIR` (default `data/backups`), `BACKUP_KEEP` (days of backups to keep, default 30) and `AUTO_BACKUP=0` to turn the hourly backup off.

## Not built yet (next phase)

- UPI QR code printed on the bill / dynamic UPI collection
- Sending the bill on WhatsApp / SMS
- Swiggy / Zomato order integration
- Stock: raw materials, recipes, wastage
- More than one outlet
- Table reservations
- Working without the server computer (offline mode on each device)
