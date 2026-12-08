# Setting up the POS at the shop

This guide runs the POS on **one computer in the shop**, with no internet needed. To run it online instead (Supabase + Vercel, one web link for every device), see [SUPABASE-SETUP.md](SUPABASE-SETUP.md).

The POS runs on **one computer in the shop** (the billing PC). Waiters' phones and the kitchen screen open it in the browser over the **shop Wi-Fi**. It costs nothing, and billing keeps working even when the internet is down.

The steps below are for a **Windows** billing PC.

## 1. Before you start

- The billing PC and every phone/tablet must be on the **same Wi-Fi**.
- In the Wi-Fi router, give the billing PC a **fixed IP address** (often called "DHCP reservation" or "static lease"). Then the address the phones use never changes.
- In Windows **Settings → System → Power**, set **Sleep: Never** while plugged in. A sleeping PC means phones cannot take orders.

## 2. Install (once)

1. Install **Node.js LTS** from <https://nodejs.org> (keep all the default options).
2. Copy the POS folder to the PC, for example to `C:\AlMadinaPOS`. To get it from GitHub: open the repository, choose the `claude/almadina-pos-v1` branch, then **Code → Download ZIP**, and unzip it.
3. Open the `windows` folder and double-click **`1 - Install.bat`**. It needs the internet and takes a few minutes.

## 3. Start the POS

- Double-click **`windows\Start POS.bat`**. A black window opens. **Keep it open** (you can minimise it). The POS opens in the browser by itself.
- The window shows the address for phones, for example `http://192.168.1.20:3000`. Open that on each waiter's phone and on the kitchen screen. Bookmark it, or use **Add to Home screen**.
- The first time, Windows asks whether to allow Node.js on the network. Tick **Private networks** and press **Allow**. If phones cannot connect, this is usually why.
- If the POS ever stops, the window restarts it by itself after 5 seconds.

**Start automatically:** double-click **`3 - Start automatically.bat`** once. From then on the POS starts, minimised, whenever the PC is switched on. Use `4 - Stop starting automatically.bat` to undo this.

## 4. First login (Owner, PIN 1234)

Go to **Settings** and:
- Fill in the address, phone and GSTIN, and check the GST rate.
- Set up the real tables.
- Under **Staff**, change **every PIN**. The default PINs are listed in the README.
- Under **Menu**, enter the real prices. The starter menu has placeholder prices.

## 5. Printer

- Make the thermal printer the **default printer** in Windows.
- In the first print dialog, set **Margins: None** and untick **Headers and footers**.
- To print without the dialog every time, change the Chrome shortcut's target to end with ` --kiosk-printing`.
- **Kitchen printer:** on the device connected to it, open **Kitchen** and tick **Auto-print KOTs here**.

## 6. Backups (automatic)

While the POS is running it saves a full copy every hour, one file per day, and keeps 30 days. They go in `data\backups` inside the POS folder. You can check them under **Settings → Backups**, which also has **Back up now** and **Download a copy**.

**Free off-site copy with Google Drive (recommended):** if the PC is stolen or the disk dies, the copies on it are lost too.
1. Install **Google Drive for desktop** and sign in with the shop's Google account.
2. Create a folder in Google Drive, for example `My Drive\AlMadina-Backups`.
3. In the POS folder, create a text file named **`backup-folder.txt`** containing just that folder's path, for example:
   ```
   G:\My Drive\AlMadina-Backups
   ```
4. Restart the POS. **Settings → Backups** now shows the Google Drive folder, and every backup is uploaded automatically.

**Restore a backup** (replaces everything): close the POS window, open a terminal in the POS folder and run `npm run db:restore -- "data\backups\almadina-2026-12-08.json.gz"` (use the file you want), type `YES`, then start the POS again.

## 7. Owner checking sales from home (optional, free)

Use **Tailscale**. It connects the owner's phone to the shop PC privately, without opening the POS to the internet.
1. Install Tailscale on the billing PC (<https://tailscale.com/download>) and sign in.
2. Install the Tailscale app on the owner's phone and sign in with the **same account**.
3. On the phone, open `http://<the PC's Tailscale name>:3000`. The Tailscale app shows the PC's name, for example `http://billing-pc:3000`.

This works whenever the shop PC is on and has internet. Billing in the shop does not depend on it. Tailscale's free plan is meant for personal use, so check their current terms for business use.

## 8. Updating to a new version

Close the POS window and double-click **`2 - Update.bat`**. If the folder came from a ZIP, download the new ZIP first and copy it over the old folder. **Keep the `data` folder**, because it holds all the bills.

## Problems

| Problem | Fix |
|---|---|
| Phones show "The POS server is not running at this address" or cannot connect | Check that the POS window is open on the billing PC and that the phone is on the shop Wi-Fi. Check the address shown in the POS window, and allow Node.js in Windows Firewall (Private networks). |
| "Port 3000 is already in use" | The POS is already running. Look for its window or open `http://localhost:3000`. |
| Bill prints with a big margin or a header | Set Margins: None and untick Headers and footers in the print dialog. |
