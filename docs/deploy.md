# Putting CineVerse online for free (Render + Neon)

One Render web service runs the API and serves the React app. Neon hosts the PostgreSQL database.
Neither needs a payment card on its free plan. **If a page asks for a card, stop: you picked a paid option.**

## 1. Create the database (Neon)

1. Sign up at [neon.com](https://neon.com) and create a project. Region: **AWS Asia Pacific (Singapore)**.
2. Press **Connect** and copy the connection string. It starts with `postgresql://` and ends with `sslmode=require`.
   It contains the password, so do not put it in the repo, a chat or a screenshot.

There is nothing to import. The app creates its tables and fills the catalogue the first time it starts.

## 2. Create the website (Render)

1. Sign up at [render.com](https://render.com) with the GitHub account that can see this repo.
2. **New → Blueprint**, pick this repo. Render reads `render.yaml` and asks for three values:

   | Name | Value |
   |------|-------|
   | `DATABASE_URL` | the Neon connection string |
   | `ADMIN_EMAIL` | the email you want to sign in with as admin |
   | `ADMIN_PASSWORD` | a new password: 8+ characters with a letter and a number |

3. Apply, and wait for the first deploy. The link looks like `https://cineverse-xxxx.onrender.com`.

Optional: add `TMDB_API_KEY` under **Environment** for the live movie catalogue.
The demo logins from the README do **not** exist on the live site.

## 3. Check it

- [ ] Sign in as admin, change the password in **Profile**, then delete `ADMIN_PASSWORD` *and* `ADMIN_EMAIL` in Render.
- [ ] Open the same show in two browsers with two accounts. Hold a seat in one; it turns grey in the other.
- [ ] Make a booking, press **Manual Deploy** in Render, and check that the account and booking are still there.
- [ ] In Render's **Logs**, the address at the start of each request line should be your own public IP
      (search "what is my ip"). If it is not, adjust `TRUST_PROXY`. A wrong value makes everyone share one login limit.

## What "free" means

- After 15 minutes without visitors Render sleeps. The next visit takes about a minute, so **open the site before a demo**.
- Neon sleeps after 5 minutes without queries and wakes by itself. The app does not query while nobody is using it.
- Neon Free allows 100 compute hours a month, 1 GB of storage and 5 GB of transfer. Render allows 750 hours a month.
  Going over pauses the service until next month. Do not set up a pinger to keep the site awake; it burns those hours.
- Limits change: [Neon plans](https://neon.com/docs/introduction/plans), [Render free](https://render.com/docs/free).

## How the database code works

`server/src/db.js` gives every route one async interface with two drivers: SQLite when `DATABASE_URL` is empty
(local development, nothing to install) and PostgreSQL when it is set. Read the comment there before writing a query.

**Schema changes** need both: a new numbered file in `server/db/postgres/migrations/` (never edit one that has been
deployed) and the matching change in `server/src/database/sqlite.js`. Migrations run by themselves at startup.

**Seat locking.** Holds and sold seats are in two tables, so unique keys alone cannot stop a hold racing a checkout.
Hold, release, confirm, cancel and expiry all first take the same per-show lock (`pg_advisory_xact_lock`), and only
then read the clock and the seats. A hold that ran out while waiting is rejected. The primary keys stay as a second
line of defence. Event bookings and admin edits of that event share a lock in the same way.

**Startup** creates missing tables, films and shows for the next 7 days, and moves past demo events forward. So a site
that slept for a week is correct again as soon as it wakes.

**Tests on PostgreSQL.** The whole API suite runs on both databases when a test database is available:

```bash
docker run --rm -d -p 5432:5432 -e POSTGRES_USER=cineverse -e POSTGRES_PASSWORD=cineverse -e POSTGRES_DB=cineverse_test postgres:16-alpine
TEST_DATABASE_URL=postgres://cineverse:cineverse@localhost:5432/cineverse_test npm test
```
