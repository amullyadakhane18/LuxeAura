import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { JewelleryService } from '../../services/jewellery.service';

@Component({
  selector: 'app-hero-section',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './hero-section.component.html',
  styleUrl: './hero-section.component.css'
})
export class HeroSectionComponent {
  private readonly jewelleryService = inject(JewelleryService);

  openAppointment() {
    this.jewelleryService.openAppointmentModal();
  }

  scrollToCollections() {
    const el = document.getElementById('signature-collections');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }
}
