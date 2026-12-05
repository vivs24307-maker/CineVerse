import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

const CityContext = createContext(null);
const KEY = 'cineverse_city';

export function CityProvider({ children }) {
  const [cities, setCities] = useState([]);
  const [slug, setSlug] = useState(() => localStorage.getItem(KEY));
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    api.get('/cities').then((d) => setCities(d.cities)).catch(() => {});
  }, []);

  const chooseCity = (s) => {
    localStorage.setItem(KEY, s);
    setSlug(s);
    setPickerOpen(false);
  };

  const citySlug = slug || 'mumbai';
  const city = cities.find((c) => c.slug === citySlug) || null;
  const value = useMemo(
    () => ({ cities, city, citySlug, chooseCity, pickerOpen, setPickerOpen }),
    [cities, city, citySlug, pickerOpen],
  );
  return <CityContext.Provider value={value}>{children}</CityContext.Provider>;
}

export const useCity = () => useContext(CityContext);
