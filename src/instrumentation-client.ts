// Zod sprawdza przy starcie, czy działa eval, a CSP strony go blokuje i zgłasza to w konsoli. Wyłączamy samo sprawdzanie.
import { config } from 'zod/v4/core';

config({ jitless: true });
