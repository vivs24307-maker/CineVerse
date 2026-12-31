import userEvent from '@testing-library/user-event';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../src/api.js';
import Movies from '../src/pages/Movies.jsx';
import Events from '../src/pages/Events.jsx';
import SeatLayout from '../src/pages/SeatLayout.jsx';
import Checkout from '../src/pages/Checkout.jsx';

const { toast, user } = vi.hoisted(() => ({ toast: vi.fn(), user: { id: 1, name: 'Riya' } }));
vi.mock('../src/context/AuthContext.jsx', () => ({ useAuth: () => ({ user }) }));
vi.mock('../src/context/ToastContext.jsx', () => ({ useToast: () => toast }));
vi.mock('../src/context/CityContext.jsx', () => ({ useCity: () => ({ citySlug: 'mumbai', city: { name: 'Mumbai' } }) }));

const show = {
  movie: { title: 'Test Film', certificate: 'UA' }, starts_at: '2099-06-01T19:00',
  theatre_name: 'Test Cinema', screen_name: 'Screen 1', format: '2D', language: 'English',
  layout: { categories: [{ name: 'Classic', price: 150, rows: ['A'], cols: 4 }] },
};

function CurrentUrl() {
  const { search } = useLocation();
  return <output aria-label="Query parameters">{search}</output>;
}

function renderPage(path, url, Page) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <CurrentUrl />
      <Routes><Route path={path} element={<Page />} /></Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('movie filters load from URL and update the query and API request', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async (path) =>
    path === '/movies/filters' ? { languages: ['English'], genres: ['Drama'] } : { movies: [] });
  renderPage('/movies', '/movies?genre=Drama', Movies);
  expect((await screen.findByRole('button', { name: 'Drama' })).classList.contains('active')).toBe(true);
  expect(get).toHaveBeenCalledWith(expect.stringContaining('genre=Drama'));
  fireEvent.click(screen.getByRole('button', { name: 'English' }));
  expect(screen.getByLabelText('Query parameters').textContent).toContain('language=English');
  await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining('language=English')));
});

test('event URL filters are reflected in tabs and carried to the API', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ events: [], countsByType: {} });
  renderPage('/events', '/events?type=comedy&sort=date', Events);
  expect(screen.getByRole('tab', { name: 'Comedy' }).getAttribute('aria-selected')).toBe('true');
  expect(get).toHaveBeenCalledWith('/events?city=mumbai&type=comedy&sort=date');
  await userEvent.setup().click(screen.getByRole('tab', { name: 'Sports' }));
  expect(screen.getByLabelText('Query parameters').textContent).toContain('type=sports');
  await waitFor(() => expect(get).toHaveBeenCalledWith('/events?city=mumbai&type=sports&sort=date'));
});

test('2D picker shows selected seats and total in its booking bar', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ show, unavailable: [], isPast: false });
  renderPage('/shows/:id/seats/map', '/shows/7/seats/map', SeatLayout);
  fireEvent.click(await screen.findByRole('button', { name: 'Select seats' }));
  fireEvent.click(screen.getByRole('button', { name: /Seat A1/ }));
  expect(screen.getByText('2 seats: A1, A2')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Pay ₹300' }).disabled).toBe(false);
});

test('checkout renders held seats, warns near expiry and ignores an older quote', async () => {
  const expiresAt = Date.now() + 60_000;
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/food') return { items: [{ id: 1, name: 'Popcorn', category: 'Snacks', price: 50 }] };
    if (path === '/offers') return { coupons: [] };
    return { show, myHold: { seats: ['A1'], expiresAt } };
  });
  const pending = [];
  vi.spyOn(api, 'post').mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  renderPage('/checkout/:showId', '/checkout/7', Checkout);
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain('under 90 seconds');
  expect(screen.getByText('Seats A1')).toBeTruthy();
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(screen.getByRole('button', { name: 'Pay' }).disabled).toBe(true);
  const quote = (total) => ({ quote: { total, seats: [{ category: 'Classic' }], ticketAmount: 150, convenienceFee: 20, perks: [] } });
  await act(async () => pending[1](quote(220)));
  await act(async () => pending[0](quote(170)));
  expect(screen.getByRole('button', { name: 'Pay ₹220' }).disabled).toBe(false);
});

test('successful payment reveals a QR before opening the confirmation page', async () => {
  const expiresAt = Date.now() + 120_000;
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path === '/food') return { items: [] };
    if (path === '/offers') return { coupons: [] };
    return { show, myHold: { seats: ['A1'], expiresAt } };
  });
  const post = vi.spyOn(api, 'post').mockImplementation(async (path) => path.endsWith('/preview')
    ? { quote: { total: 170, seats: [{ category: 'Classic' }], ticketAmount: 150, convenienceFee: 20, perks: [] } }
    : { booking: { code: 'CVTEST1234', seats: [{ id: 'A1' }] } });
  render(
    <MemoryRouter initialEntries={['/checkout/7']}>
      <Routes>
        <Route path="/checkout/:showId" element={<Checkout />} />
        <Route path="/bookings/:code" element={<h1>Confirmed ticket</h1>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Pay ₹170' }));
  const reveal = await screen.findByRole('heading', { name: 'Booking confirmed' }, { timeout: 2500 });
  expect(reveal.parentElement.querySelector('svg')).toBeTruthy();
  expect(await screen.findByRole('heading', { name: 'Confirmed ticket' })).toBeTruthy();
  expect(post).toHaveBeenCalledWith('/bookings', expect.objectContaining({ expectedTotal: 170 }));
});
