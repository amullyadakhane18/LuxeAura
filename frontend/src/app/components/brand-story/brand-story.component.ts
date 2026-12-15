import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { JewelleryService } from '../../services/jewellery.service';

@Component({
  selector: 'app-brand-story',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './brand-story.component.html',
  styleUrl: './brand-story.component.css'
})
export class BrandStoryComponent {
  private readonly jewelleryService = inject(JewelleryService);

  readonly story = this.jewelleryService.atelierStory;

  openAppointment() {
    this.jewelleryService.openAppointmentModal();
  }
}
