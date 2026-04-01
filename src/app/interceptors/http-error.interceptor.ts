import { Injectable } from '@angular/core';
import {
  HttpInterceptor,
  HttpRequest,
  HttpHandler,
  HttpEvent,
  HttpErrorResponse,
  HTTP_INTERCEPTORS,
} from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';

@Injectable()
export class HttpErrorInterceptor implements HttpInterceptor {
  constructor(private router: Router, private toastr: ToastrService) {}

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    return next.handle(req).pipe(
      catchError((error: HttpErrorResponse) => {
        if (error.status === 0) {
          // Network error or backend unreachable
          this.toastr.error(
            'Unable to reach the server. Please check your connection and ensure the backend is running.',
            'Connection Error',
            { timeOut: 6000, disableTimeOut: false }
          );
        } else if (error.status === 401) {
          this.toastr.warning('Your session has expired. Please log in again.', 'Session Expired');
          this.router.navigate(['/login']);
        } else if (error.status === 403) {
          this.toastr.error('You do not have permission to perform this action.', 'Access Denied');
        } else if (error.status === 400) {
          // Validation errors — extract field messages if available
          const body = error.error;
          if (body?.errors) {
            const messages = Object.values(body.errors).flat().join('; ');
            this.toastr.error(messages, 'Validation Error', { timeOut: 8000 });
          } else {
            this.toastr.error(body?.detail || 'Bad request.', 'Validation Error');
          }
        } else if (error.status >= 500) {
          const correlationId = error.error?.correlationId;
          const msg = correlationId
            ? `Server error. Correlation ID: ${correlationId}`
            : 'An unexpected server error occurred. Please try again.';
          this.toastr.error(msg, 'Server Error', { timeOut: 8000 });
        } else {
          this.toastr.error(`Unexpected error (${error.status}).`, 'Error');
        }

        return throwError(() => error);
      })
    );
  }
}

export const httpErrorInterceptorProvider = {
  provide: HTTP_INTERCEPTORS,
  useClass: HttpErrorInterceptor,
  multi: true,
};
