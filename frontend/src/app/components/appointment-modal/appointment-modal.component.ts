import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { JewelleryService } from '../../services/jewellery.service';

@Component({
  selector: 'app-appointment-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './appointment-modal.component.html',
  styleUrl: './appointment-modal.component.css'
})
export class AppointmentModalComponent {
  private readonly jewelleryService = inject(JewelleryService);

  readonly isOpen = this.jewelleryService.isAppointmentModalOpen;
  readonly isSubmitted = signal<boolean>(false);

  formData = {
    fullName: '',
    email: '',
    phone: '',
    city: 'New Delhi (The Chanakya)',
    interest: 'Bespoke Bridal Suite & Haute Joaillerie',
    preferredDate: '',
    notes: ''
  };

  close() {
    this.jewelleryService.closeAppointmentModal();
    this.isSubmitted.set(false);
  }

  submitBooking() {
    if (!this.formData.fullName || !this.formData.email) {
      return;
    }
    this.isSubmitted.set(true);
  }
}
