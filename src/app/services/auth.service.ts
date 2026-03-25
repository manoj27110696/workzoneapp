import { Injectable } from '@angular/core';
import { Router } from '@angular/router';

const AUTH_KEY = 'rip_auth_user';

@Injectable({ providedIn: 'root' })
export class AuthService {
  constructor(private router: Router) {}

  login(username: string, password: string, role?: string): boolean {
    // Simple credential check — replace with real auth when a backend exists
    if (username && password) {
      localStorage.setItem(AUTH_KEY, JSON.stringify({ username, role: role ?? '' }));
      return true;
    }
    return false;
  }

  logout(): void {
    localStorage.removeItem(AUTH_KEY);
    this.router.navigate(['/login']);
  }

  isLoggedIn(): boolean {
    return !!localStorage.getItem(AUTH_KEY);
  }

  getUsername(): string {
    const raw = localStorage.getItem(AUTH_KEY);
    return raw ? JSON.parse(raw).username : '';
  }

  getRole(): string {
    const raw = localStorage.getItem(AUTH_KEY);
    return raw ? JSON.parse(raw).role ?? '' : '';
  }
}
