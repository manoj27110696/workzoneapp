import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';

const AUTH_KEY = 'rip_auth_user';
const TOKEN_KEY = 'rip_auth_token';

export interface LoginResponse {
  token: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  redirectUrl: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly loginUrl = `${environment.apiUrl}/api/auth/login`;

  constructor(private http: HttpClient, private router: Router) {}

  login(email: string, password: string): Observable<LoginResponse> {
    return this.http.post<LoginResponse>(this.loginUrl, { email, password }).pipe(
      tap(res => {
        localStorage.setItem(TOKEN_KEY, res.token);
        localStorage.setItem(AUTH_KEY, JSON.stringify({
          username: res.email,
          firstName: res.firstName,
          lastName: res.lastName,
          role: res.role,
        }));
      })
    );
  }

  logout(): void {
    localStorage.removeItem(AUTH_KEY);
    localStorage.removeItem(TOKEN_KEY);
    this.router.navigate(['/login']);
  }

  isLoggedIn(): boolean {
    return !!localStorage.getItem(TOKEN_KEY);
  }

  getToken(): string {
    return localStorage.getItem(TOKEN_KEY) ?? '';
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

