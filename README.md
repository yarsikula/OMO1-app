# OMO1: TO-BE process prototype (Node.js)

A small web app that walks through the TO-BE BPMN diagram of the restaurant order and complaint process. At the business rule task **"DMN decision table"** it evaluates the real DMN table (hit policy **FIRST**), and that decides who handles a complaint and how.

Both source models are in [`process/`](process/):

- `to-be-process.bpmn`: the TO-BE diagram (pools Customer and Restaurant, lanes Manager / Kitchen / Service / System)
- `complaint-decision.dmn`: the decision table (complaint type, severity, recurring, safety issue → resolution method, responsibility)

The app reads the `.dmn` file at runtime. If you change the table, the app follows it.

## How to run

You need **Node.js 18 or newer**. There are no dependencies to install.

```bash
npm start          # http://localhost:3000
npm test           # automated tests: happy path, exceptions, every DMN rule
npm run demo       # prints the happy path and exception paths in the terminal
```

Use `PORT=8080 npm start` to pick another port.

Open these screens, ideally side by side. They update live:

| URL | Who | What |
|---|---|---|
| `/kiosk` | Customer | Vertical 9:16 kiosk: menu with live prices, cart, payment, order tracking, complaint |
| `/remote` | Customer | Same offer, ordered remotely (phone or web) |
| `/staff` | Kitchen, System, Service, Manager | One column per lane, pick-up board, all orders and complaints, DMN table |
| `/admin` | Operations | Change prices in real time, inventory records, process log |
| `/diagram` | Anyone | The BPMN diagram with the path of a chosen order or complaint highlighted* |

\* The diagram viewer (bpmn-js) loads from unpkg.com, so it needs internet. Without it, the page still shows the list of steps.

## Demo scripts

### Happy path
1. **Kiosk**: tap *Classic burger* and *Cola*, then press **Go to cart**. The system checks stock, reserves it and asks for payment. Press **Pay**. The order gets a number and status `in process`.
2. **Staff → Kitchen**: press **Output OK**.
3. **Staff → System: scanner**: press **Scan: OK**. The order shows as *Ready for pick-up* on the board.
4. **Staff → Service**: press **Hand over the order**. Stock is written off.
5. **Kiosk**: press **Everything is OK**. The order ends in *Order accepted*.

### Exception paths
- **Not enough stock** (REQ-F-01/02/14): order **5 Classic burgers**. There are only 4 beef patties, so the kiosk shows what is missing and the customer modifies the order. Payment is blocked until the stock check passes.
- **Kitchen output not OK** (REQ-F-10): press *Not OK → correct it*. The order loops back to *Checks the output*.
- **Scanner finds an error** (REQ-F-07): *Error in Kitchen* sends it back to the kitchen check. *Error in Service* means Service corrects it and the order is scanned again.
- **Complaint** (REQ-F-08/09/11/12, UC-03): after hand-over, press **Something is wrong** on the kiosk and fill in the form. The DMN table decides:

| Input (type, severity, recurring, safety) | DMN rule → result | Path in the app |
|---|---|---|
| any, any, any, **Yes** | 1 → Stop service…, **Manager** | Escalated, manager is notified. Manager accepts (remake or coupon) or rejects |
| Missing item, Low, No, No | 3 → Item completion, Service | Employee path: "No", only that part is fixed, then rescanned |
| Incorrect item, Medium, No, No | 4 → Order replacement, Service | Employee path: "Yes", whole order is remade (stock reserved again) |
| Other complaint, High, No, No | 7 → Individual assessment, **Manager** | Escalated |

If no rule matches (the table does not cover every combination, for example *Missing item, High, No, No*), the complaint goes to the **Manager** as a safe default.

## Requirements coverage

| ID | Requirement | Where in the app |
|---|---|---|
| REQ-F-01 | Notify customer of shortage | System *Notifies the customer…* → kiosk shows what is missing |
| REQ-F-02 | Customer can change the order | Kiosk **Update order** / **Modify order** → *Modifies the order* → stock checked again |
| REQ-F-03 | Prompt the customer to pay | After reservation the kiosk shows the **Pay** screen |
| REQ-F-04 | Check stock before payment | *Checks inventory* runs on **Go to cart**, before payment |
| REQ-F-05 | Reserve raw materials | *Reserves inventory*: the "Reserved" column on `/admin` |
| REQ-F-06 | Update stock after each order | *Updates ingredient inventory* + *Executes a database transaction* on hand-over |
| REQ-F-07 | Check the order before issuing | System *Scans the order* (simulated result: OK / error in Kitchen / error in Service) |
| REQ-F-08 | Decide who handles a complaint | Business rule task evaluates `complaint-decision.dmn` (FIRST) → gateway *Who needs to handle it?* |
| REQ-F-09 | Decide how to handle a complaint | DMN *Resolution method* + manager evaluates using *SOP: Complaint handling* (shown on screen) |
| REQ-F-10 | Kitchen checks output | Kitchen *Checks the output* with *SOP: Completeness check* |
| REQ-F-11 | Escalate a complaint to the manager | *Escalates the complaint*: status `escalated` + notification on the Manager column |
| REQ-F-12 | Whole order or just a part? | Gateway *Does the entire order need to be remade?* (suggested from the DMN result) |
| REQ-F-13 | Customer creates an order | Kiosk / remote: *Order creation* → *Goes to the cart* |
| REQ-F-14 | Refuse order without enough stock | Gateway *Is there sufficient stock?* = No → payment is refused |
| REQ-NF-01 | Vertical 9:16 kiosk | `/kiosk` is a fixed 9:16 portrait frame |
| REQ-NF-02 | Current prices shown | Every product tile shows its price |
| REQ-NF-03 | Prices change in real time | `/admin` → Save. Open kiosks update at once (Server-Sent Events) and the price flashes |
| REQ-NF-04 | Purchase remotely | `/remote`. Orders carry `channel: remote` |

**Entities and statuses (UC-01 to UC-03)**

- Order: `created → in process → ready for delivery → issued`, or `complained → (in process → ready for delivery →) issued`. Attributes: ID (pick-up number, from 101), products, price, creation time, status, completion time.
- Complaint: `created → escalated → resolved / rejected`. Attributes: ID, customer name, responsible employee (from the DMN), creation time, completion time, status, subject, form of compensation.

## How it is built

- `src/engine.js`: the process engine. Each method is one step of the diagram, and every step is logged with its BPMN element id and lane. That log is what `/diagram` highlights.
- `src/dmn.js`: parses the `.dmn` XML and evaluates it with its hit policy. `Any`, `-` or an empty cell match anything.
- `src/seed.js`: demo menu, recipes, starting stock, and the two SOP data objects.
- `src/server.js`: plain Node `http` server: JSON API, static pages, live updates over Server-Sent Events.
- `public/`: plain HTML/JS pages, no build step.

Data is kept in memory. Restarting the server, or pressing **Reset demo data** on the home page, starts again from the seed data.

### Assumptions where the documents leave room
- Products are split by station: burgers, wraps and fries are made in the **Kitchen**; drinks and ice cream are prepared by **Service**. Both parts meet at the *Assembly* gateway.
- The scanner is simulated: staff choose what it finds.
- Payment is simulated with one button.
- On the employee path, the "No" answer (fix only part) goes to Service *Corrects / completes the output* and back to the scanner, as the diagram's flow goes to *Scans the order*.
- A remake reserves the raw materials again. If stock has run out, the app refuses the remake and the manager can give a coupon instead.
