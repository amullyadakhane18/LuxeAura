import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { JewelleryService } from '../../services/jewellery.service';

@Component({
  selector: 'app-footer',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule],
  templateUrl: './footer.component.html',
  styleUrl: './footer.component.css'
})
export class FooterComponent {
  private readonly jewelleryService = inject(JewelleryService);

  readonly newsletterEmail = signal<string>('');
  readonly newsletterSubmitted = signal<boolean>(false);

  onSubscribe(): void {
    const email = this.newsletterEmail().trim();
    if (email && email.includes('@')) {
      this.newsletterSubmitted.set(true);
    }
  }

  openAppointment() {
    this.jewelleryService.openAppointmentModal();
  }

  scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
