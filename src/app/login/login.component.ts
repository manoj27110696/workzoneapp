import { Component } from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss'],
})
export class LoginComponent {
  form: FormGroup;
  errorMessage = '';
  showPassword = false;
  readonly roles = [
    {
      value: 'ODOT Planners',
      label: 'ODOT Planners',
      description: 'Planning and project oversight',
      iconClass: 'fa-solid fa-route'
    },
    {
      value: 'Communication Staff',
      label: 'Communication Staff',
      description: 'Public notices and outreach',
      iconClass: 'fa-solid fa-bullhorn'
    },
    {
      value: 'District Managers',
      label: 'District Managers',
      description: 'Regional operations and approvals',
      iconClass: 'fa-solid fa-building'
    }
  ] as const;

  constructor(
    private fb: FormBuilder,
    private auth: AuthService,
    private router: Router
  ) {
    this.form = this.fb.group({
      username: ['', Validators.required],
      password: ['', Validators.required],
    });
  }

  onSubmit(): void {
    this.errorMessage = '';
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { username, password } = this.form.value;
    if (this.auth.login(username, password)) {
      this.router.navigate(['/planner']);
    } else {
      this.errorMessage = 'Invalid username or password.';
    }
  }
}
