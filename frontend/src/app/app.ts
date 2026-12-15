import { Component, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs';
import { NavbarComponent } from './components/navbar/navbar.component';
import { FooterComponent } from './components/footer/footer.component';
import { AppointmentModalComponent } from './components/appointment-modal/appointment-modal.component';
import { ProductModalComponent } from './components/product-modal/product-modal.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    NavbarComponent,
    FooterComponent,
    AppointmentModalComponent,
    ProductModalComponent
  ],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  title = 'LuxeAura — Haute Joaillerie & Modern Heirlooms';
  private readonly router = inject(Router);

  readonly isAdminRoute = signal<boolean>(
    typeof window !== 'undefined' ? window.location.pathname.startsWith('/admin') : false
  );

  constructor() {
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd)
    ).subscribe((event: any) => {
      const url = event.urlAfterRedirects || event.url || '';
      this.isAdminRoute.set(url.startsWith('/admin'));
    });
  }
}
