import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { JewelleryService } from '../../services/jewellery.service';

@Component({
  selector: 'app-editorial-campaign',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './editorial-campaign.component.html',
  styleUrl: './editorial-campaign.component.css'
})
export class EditorialCampaignComponent {
  private readonly jewelleryService = inject(JewelleryService);

  openAppointment() {
    this.jewelleryService.openAppointmentModal();
  }
}
