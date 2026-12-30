# Moving CineVerse to PostgreSQL (Render Free + Neon Free)

**Status: step 1 and 2 are done. The app still runs on SQLite, so it is not ready to deploy on Neon yet.**

| Step | State |
|------|-------|
| 1. Schema as real migrations (`server/db/postgres/migrations`, `npm run db:migrate --prefix server`) | Done |
| 2. Seat inventory adapter (`server/src/pg/seatInventory.js`) with concurrency tests on real PostgreSQL | Done |
| 3. Port the remaining routes, seed, show scheduler and TMDB sync from `db.prepare()` to the pool | To do |
| 4. Test startup catch-up against a database that is a day old (sleeping free service) | To do |
| 5. First-admin creation, visible "simulated checkout" banner, secrets only in Render settings | To do |
| 6. Deploy, then check live seats in two tabs and that a booking survives a redeploy | To do |

## Seat locking

Holds and sold seats are in two tables, so unique keys alone cannot stop a hold racing a checkout. Hold, release,
confirm, cancel and expiry all start by taking the same per-show lock (`pg_advisory_xact_lock`), and only then read
the clock and the seats. So a request that waited sees what the previous one committed, and a hold that ran out
while waiting is rejected. The primary keys stay as a second line of defence and turn into a 409.

The 30-second expiry sweep only runs for shows whose seat map is open somewhere, plus once at startup. With nobody
picking seats it makes no query, so Neon can scale to zero.

## Running the tests

```bash
docker run --rm -d -p 5432:5432 -e POSTGRES_USER=cineverse -e POSTGRES_PASSWORD=cineverse -e POSTGRES_DB=cineverse_test postgres:16-alpine
TEST_DATABASE_URL=postgres://cineverse:cineverse@localhost:5432/cineverse_test npm test --prefix server
```

Without `TEST_DATABASE_URL` the PostgreSQL tests are skipped.
