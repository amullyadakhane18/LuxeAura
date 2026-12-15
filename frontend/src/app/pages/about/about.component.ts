import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { JewelleryService } from '../../services/jewellery.service';

@Component({
  selector: 'app-about',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './about.component.html',
  styleUrl: './about.component.css'
})
export class AboutComponent {
  private readonly jewelleryService = inject(JewelleryService);

  readonly story = this.jewelleryService.atelierStory;

  openAppointment(): void {
    this.jewelleryService.openAppointmentModal();
  }
}
