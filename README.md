# 🎬 CineVerse — Movie Ticket Booking Platform

CineVerse started as a set of static HTML pages for our DTI college project (Group 24).
**v2 turns it into a full stack app** inspired by BookMyShow / District: a React frontend, an
Express REST API and a SQLite database, with an **immersive 3D seat picker**, real seat locking, live seat updates,
a payments flow, QR tickets and an admin dashboard.

> The original static version is kept in [`legacy/`](legacy/) for reference.

---

## 🧊 The 3D seat experience

Choosing seats happens inside a real-time 3D cinema hall (three.js / WebGL — nothing to install, it runs in the browser):

1. **A real auditorium** – you walk in at the back of a closed, realistic hall: coffered ceiling with beams, light
   lines and downlights, fabric wall panels with warm LED strips, wall-mounted line-array speakers, red velvet curtains
   around the framed screen, a wall clock showing your show time, a reel-to-reel projector on a lit platform, brass
   handrails and step lights on the stairs, patterned carpet, real reflections and a soft glow on every light.
   Every block lights up with its **price and seats left** as you move the mouse.
   - **Free flight**: drag to look around, `W A S D` / arrow keys to fly, `E` / `Q` up and down, or use the on-screen
     `+ − ↑ ↓` buttons (hold to keep moving). You can't fly through walls, the floor or the ceiling.
   - **Tour the hall**: one click flies the camera through the whole auditorium — down the side stairs, to the stage,
     a look back at the seating, past the projector — and back. Click or press a key to take over at any time.
2. **Fly into a block** – one click and the camera glides down into that block. Pick seats one by one;
   each seat shows its row, number, price and a **view score** (how centred / how far / how much you look up).
3. **The ticket shows your exact view** – the moment you pick a seat, a ticket appears with a picture rendered
   *from that seat*: the screen, the rows in front, even the heads of people who already booked. Nobody buys blind.
4. **Sit down** – "Sit here" drops you into the seat in first person; the house lights dim, the projector beam
   comes on and you can look around.
5. **Flip to upgrade** – hit *Upgrade* and the ticket flips over to its gold side, the camera flies to the
   recliners / sofas, and you see the VIP view and the price difference before deciding.
6. **Best seats** – choose how many people, press ✨ and it finds the best neighbouring seats in the house.
7. **Live** – seats taken by other people turn grey (and get a silhouette) in real time via Server-Sent Events.
8. **Format effects** – IMAX halls get a taller screen, ScreenX wraps the picture onto the side walls, ICE lights
   the walls with LED panels, 4DX rocks your seat in first-person view, and 3D shows the red/cyan fringe on screen.


Taken seats are filled with an audience, the lights can be toggled, and on slow devices the render resolution
drops automatically. No WebGL? The app falls back to the classic 2D map (also reachable from the **2D** button).

`client/src/three/hallLayout.js` turns the seat-layout JSON into 3D positions, blocks, view scores and
best-seat / upgrade suggestions; `client/src/three/CinemaScene.js` is the renderer (camera flights, picking,
snapshots); `client/src/components/SeatStage.jsx` is the React UI around it.

**Standalone demo:** `npm run build:demo --prefix client` produces `client/dist-demo/cineverse-3d-demo.html` —
one self-contained file (no server) that you can double-click, email or host anywhere.

---

## 🎞️ Formats and the headline film

- Screens come in seven technologies: **Standard (2D / 3D), IMAX (2D / 3D), P[XL], 4DX, ScreenX, ICE and Dolby Cinema**,
  each also in a 3D flavour (IMAX 3D, 4DX 3D, ScreenX 3D…). Formats show on every showtime, can be filtered,
  and change the price. Definitions live in `server/src/lib/formats.js`.
- One film can be the **headline** (currently *Ramayana: Rise of a Legend*): it leads the home page, gets every other
  show on premium screens, and has a **Pick seats in 3D** button that jumps straight into its next IMAX show.
- **Poster:** Ramayana ships with an original title card (`client/public/posters/ramayana.svg`), not the official
  poster. To use the real one, replace that file, or open **Admin → Movies**, click the poster and paste an image link.
  Its running time (195 min) is a reported figure — edit it in `server/src/seedData.js` if it differs.
- Existing databases are upgraded in place on start-up (new films, new screens, re-planned future shows);
  users, bookings and reviews are kept.

---

## 🌃 v3: going-out app look & feel

- **New design system** (`client/src/design.css`): Bricolage Grotesque headlines with Inter text, a near-black
  "night out" palette with a pink-red accent and violet glow, and a matching warm light theme.
- **Top bar like a going-out app**: city switcher, one search box, saved items and account menu, plus a
  category strip (For you · Movies · Concerts · Comedy · Dining · Sports · Activities · Cinemas · Offers).
- **Home feed**: cinematic spotlight carousel with poster thumbnails and progress, colourful category tiles with
  live counts, **Top 10 in your city** (numbered, ranked by tickets sold and ratings), going-out and "Book a table"
  rails, a "Watch it the big way" strip for IMAX 3D / 4DX / ScreenX / P[XL] / ICE / Dolby, coupon-style offers.
- **Search everything** (`Ctrl/⌘ + K` or `/`): films, actors and directors, events and cinemas in one palette,
  with keyboard navigation and recent searches.
- **Saved ("I'm interested")**: heart any film or event; find them on the Saved page and the heart in the top bar.
- **Event passes**: after booking a concert, show or table you get a pass page with a QR code.
- **Add to calendar & share** on every ticket and pass (`.ics` file with a 2-hour reminder; the phone's share sheet).
- New event cards with date tabs and generated artwork when a picture is missing; more events across cities.
- Fixes: events no longer go stale (past, unbooked events roll forward weekly and past ones are hidden), events that
  have started can't be booked, the admin dashboard now counts event & dining revenue, mobile header no longer
  overflows small phones.

### Motion & interactions (`client/src/motion/`)
- **Page curtain**: moving between sections, a pink and an ink blade sweep up, the next page's name flashes in huge
  outlined letters, and the new page is revealed (booking steps stay instant).
- **Cards that react to the cursor**: posters, event cards and tiles tilt in 3D toward the mouse, lift, glow with an
  accent ring and a moving light glare. Posters reveal the synopsis and a "Book tickets" arrow on hover.
- **Gliding tabs**: the category underline and every tab/filter pill slides to the new selection.
- **Magnetic & pixel buttons**: main buttons lean toward the cursor; hero and premium buttons dissolve pixel by pixel.
- **Scroll reveals, word-by-word headings, counting numbers**, a back-to-top button, and the header blurs while a
  pop-up is open. All of it switches off for people who turn on "reduce motion".

---

## ✨ Features

### For movie-goers
- **City selection** – Mumbai, Delhi NCR, Bengaluru, Pune, Hyderabad; everything (movies, cinemas, shows) is filtered by city.
- **Movie catalogue** – search (title / cast / director), filter by genre & language, sort by popularity / rating / newest, "Now showing" & "Coming soon".
- **Movie pages** – synopsis, cast & crew, certificate, runtime, user **ratings & reviews** (1–10 ★).
- **Showtimes** – 7-day date strip, shows grouped by cinema, language/format filters (2D / 3D / IMAX / 4DX),
  colour-coded availability (*available / filling fast / almost full*).
- **Cinemas** – browse cinemas in your city and see everything playing at one cinema.
- **3D seat picker** (see above) plus a classic **2D seat map** – Sofa / Recliner / Premium / Classic tiers with
  different prices, aisles, and "pick N seats" auto-selection like real ticketing apps.
- **Live seat updates** – the server pushes changes over Server-Sent Events the moment anyone holds, books or cancels.
- **Seat holds** – seats are locked for **10 minutes** while you pay, so two people can never buy the same seat.
- **Checkout** – food & beverage pre-order, coupon codes, convenience fee + GST, payment method selection (simulated), countdown timer.
- **M-Ticket** – booking confirmation with a **QR code**, printable / save as PDF.
- **My bookings** – upcoming & past bookings, **cancellation with refund** (up to 2 hours before the show, 20% fee).
- **CineVerse Premium** membership – 10% off tickets, zero convenience fee, free popcorn (₹299 / 30 days, simulated payment).
- **Accounts** – sign up, log in (JWT), edit profile, change password.
- **Light and dark theme** – sun/moon button in the navbar; the choice is remembered on that device.

### For admins (`/admin`)
- Dashboard with revenue, bookings, tickets sold, users, cancellations, revenue by movie / city, bookings per day.
- All bookings table.
- Add movies, change their status, poster, headline flag and 3D flag.
- Schedule shows on any screen (with overlap detection).
- Create and enable/disable coupon codes.

---

## 🛠️ Tech stack

| Layer     | Tech |
|-----------|------|
| Frontend  | React 19, React Router 7, Vite 8, plain CSS (custom design system, responsive) |
| 3D        | three.js (WebGL): instanced seats, camera flights, raycast picking, render-to-ticket snapshots |
| Backend   | Node.js 22+, Express 5, JWT auth, bcrypt password hashing, Helmet, rate limiting, Server-Sent Events |
| Database  | SQLite locally (zero setup — the file is created automatically), PostgreSQL in production |
| Tests     | Node's built-in test runner + Supertest (API integration tests) |

---

## 🚀 Getting started

**Requirements:** Node.js **22 or newer** (`node -v`).

```bash
git clone https://github.com/vivs24307-maker/CineVerse.git
cd CineVerse
npm run install:all     # installs root, server and client dependencies
npm run dev             # starts API on :5000 and React app on :5173
```

CI uses `npm ci --ignore-scripts --prefix server` to install the locked server dependencies. The pinned SQLite package includes native binaries for supported platforms.

Open **http://localhost:5173** 🎉

The database is created and filled with demo data on first start. Shows are generated automatically
for the next 7 days and topped up every hour, so the demo never "runs out" of showtimes.

### Demo accounts

| Role  | Email                  | Password  |
|-------|------------------------|-----------|
| Admin | `admin@cineverse.com`  | `admin123` |
| User  | `demo@cineverse.com`   | `demo123`  |

### Demo coupons
`WELCOME50` · `CINE100` · `STUDENT20`

### Other commands

```bash
npm test          # run API tests
npm run seed      # wipe the database and re-seed demo data
npm run build     # build the React app into client/dist
npm run build:demo --prefix client   # single-file standalone 3D demo
npm start         # run the API; it also serves client/dist if it was built (single server, port 5000)
```

Configuration (optional): copy `server/.env.example` to `server/.env` and change `JWT_SECRET` etc.

---

## 📂 Project structure

```
CineVerse/
├── client/                 React frontend (Vite)
│   └── src/
│       ├── pages/          Home, Movies, MovieDetail, Showtimes, SeatExperience (3D), SeatLayout (2D), Checkout, ...
│       ├── three/          3D hall: hallLayout.js (geometry + scoring), CinemaScene.js (three.js renderer)
│       ├── components/     SeatStage (3D seat picker UI), Navbar, Footer, CityModal, shared UI
│       ├── demo/           standalone 3D demo entry (no backend)
│       ├── context/        Auth, City and Toast React contexts
│       ├── api.js          fetch wrapper (adds JWT, handles errors)
│       └── styles.css      design system + all styles
├── server/                 Express REST API
│   ├── src/
│   │   ├── routes/         auth, users, catalog (movies/cinemas/food/offers), shows, bookings, admin
│   │   ├── lib/            pricing, seat holds/booking helpers, show scheduler, validation
│   │   ├── middleware/     JWT auth guards
│   │   ├── db.js           one database interface (read this before writing a query)
│   │   ├── database/       SQLite and PostgreSQL drivers, SQLite schema
│   │   ├── pg/             PostgreSQL pool, migrations runner, seat locking
│   │   ├── seed.js         demo data loader
│   │   └── seedData.js     cities, cinemas, seat layouts, movies, food, coupons
│   ├── db/postgres/        PostgreSQL schema migrations
│   └── test/               API tests (run on both databases)
└── legacy/                 original static HTML version (v1)
```

## 🗄️ Database design

```
cities ─< theatres ─< screens ─< shows >─ movies ─< reviews >─ users
                                   │                              │
                                   ├─< seat_holds  (temporary, 10 min) ─┤
                                   └─< booked_seats >─ bookings >───────┘
coupons, food_items
```

- `screens.layout` stores the seat map as JSON (categories, rows, columns, aisles, prices).
- `booked_seats` has a primary key on `(show_id, seat_id)` — the database itself guarantees a seat can only be sold once.
- `seat_holds` are short-lived locks created when you click **Pay**; a booking is only accepted for seats you currently hold.
- Prices are always calculated on the server (`server/src/lib/pricing.js`), never trusted from the browser.

## 🔌 API overview

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/register`, `/api/auth/login` | Create account / log in → JWT |
| GET  | `/api/auth/me` | Current user |
| GET  | `/api/cities` | Cities |
| GET  | `/api/movies?city=&genre=&language=&q=&status=&sort=` | Movie list |
| GET  | `/api/movies/:idOrSlug` | Movie details |
| GET  | `/api/movies/:id/shows?city=&date=` | Showtimes grouped by cinema |
| GET/POST | `/api/movies/:id/reviews` | Reviews |
| GET  | `/api/theatres?city=`, `/api/theatres/:id?date=` | Cinemas |
| GET  | `/api/shows/:id` | Seat layout + unavailable seats |
| POST/DELETE | `/api/shows/:id/hold` | Hold / release seats |
| GET  | `/api/shows/:id/stream` | Live seat changes (Server-Sent Events) |
| POST | `/api/bookings/preview` | Price breakdown |
| POST | `/api/bookings` | Confirm booking |
| GET  | `/api/bookings`, `/api/bookings/:code` | My bookings / one ticket |
| POST | `/api/bookings/:code/cancel` | Cancel with refund |
| GET  | `/api/food`, `/api/offers` | Snacks menu, coupons |
| POST/DELETE | `/api/users/me/membership` | Buy / cancel Premium |
| GET  | `/api/search?q=&city=` | Films, people, events and cinemas in one search |
| GET  | `/api/trending?city=` | Top 10 films in a city |
| GET/POST/DELETE | `/api/saved` | Saved ("Interested") films and events |
| GET  | `/api/events/bookings/:code` | One event / dining pass |
| *    | `/api/admin/*` | Stats, bookings, movies, shows, coupons (admin only) |

---

## Live movie catalogue (India)

Add a TMDB v3 API key as `TMDB_API_KEY` in `server/.env` and restart the API. CineVerse checks for an overdue India catalogue refresh on startup and when visitors read the API. The default interval is six hours. Failed automatic checks retry on the next visit after 15 minutes. `TMDB_SYNC_HOURS=0` turns off automatic updates. Use **Admin → Movies → Sync Live Movies (TMDB)** to refresh manually or check the last successful update.

TMDB supplies movie listings and metadata. Cinema times, seat inventory and payments are simulated. Catalogue refreshes preserve existing show IDs and bookings.

## Seat inventory and Redis

Seat reads, holds, confirmation, cancellation and expiry go through one async inventory interface with a SQLite and a PostgreSQL version. In-process notifications update open seat maps. Set `REDIS_URL` to relay those signals between several API processes. All of them must use the same PostgreSQL database; Redis does not copy booking data or share rate limits.

## 🌍 Putting it online

`render.yaml` deploys the site to Render's free plan with a free Neon PostgreSQL database. Follow [docs/deploy.md](docs/deploy.md). The demo accounts above are never created in production.

## 🗺️ Ideas for next steps
- Real payment gateway (Razorpay test mode)
- Email / SMS tickets
- Events, concerts and dining sections (District style)
- Trailers on movie pages, wishlists, "notify me" for coming soon

*Payments in this project are simulated. No real money is charged.*
