import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
