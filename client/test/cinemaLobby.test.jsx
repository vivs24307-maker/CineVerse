import { api } from '../src/api.js';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import CinemaLobby from '../src/components/CinemaLobby.jsx';
import { mountCinemaLobby } from '../src/three/cinemaLobby.js';

vi.mock('../src/three/cinemaLobby.js', () => ({ mountCinemaLobby: vi.fn() }));
afterEach(cleanup);

test('booking links remain available when WebGL cannot start', async () => {
  mountCinemaLobby.mockImplementation(() => { throw new Error('WebGL unavailable'); });
  render(
    <MemoryRouter>
      <CinemaLobby movies={[{ id: 7, slug: 'test-film', title: 'Test Film' }]} />
    </MemoryRouter>,
  );
  await waitFor(() => expect(mountCinemaLobby).toHaveBeenCalledOnce());
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Your night');
  expect(screen.getByRole('link', { name: 'Browse movies' }).getAttribute('href')).toBe('/movies');
  expect(screen.getByRole('link', { name: 'Test Film showtimes' }).getAttribute('href')).toBe('/movies/test-film/tickets');
  expect(screen.queryByText(/Drag to look around/)).toBeNull();
});

test('skipping the auditorium intro offers a direct jump to seat selection', async () => {
  let complete;
  const scene = {
    setExploring: vi.fn(),
    enterAuditorium: vi.fn((onComplete) => { complete = onComplete; }),
    skipAuditorium: vi.fn(() => complete()),
    dispose: vi.fn(),
  };
  mountCinemaLobby.mockReturnValue(scene);
  const get = vi.spyOn(api, 'get').mockResolvedValue({ show: { id: 73 } });
  try {
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<CinemaLobby movies={[{ id: 7, slug: 'test-film', title: 'Test Film' }]} citySlug="pune" />} />
          <Route path="/shows/73/seats" element={<h1>Seat selection</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Explore lobby' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter auditorium' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip intro' }));
    expect(screen.getByRole('status').textContent).toContain('Test Film');
    fireEvent.click(screen.getByRole('button', { name: 'Pick seats' }));
    expect(await screen.findByRole('heading', { name: 'Seat selection' })).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/movies/7/next-show?city=pune');
  } finally {
    get.mockRestore();
  }
});
