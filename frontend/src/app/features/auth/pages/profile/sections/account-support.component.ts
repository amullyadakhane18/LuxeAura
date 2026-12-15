import { Component, EventEmitter, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AccountSection } from '../../../models/account.model';

interface SupportFaqItem {
  question: string;
  answer: string;
}

const SUPPORT_FAQS: SupportFaqItem[] = [
  {
    question: 'Are all LuxeAura gold and diamond creations certified?',
    answer:
      'Every gold creation is BIS 916 Hallmarked with its unique HUID code, and all solitaires and fine diamonds are accompanied by independent GIA or IGI grading dossiers.'
  },
  {
    question: 'How is insured delivery handled for high-value jewellery?',
    answer:
      'All orders are dispatched in tamper-evident, velvet-lined security coffrets via our dedicated armoured logistics partners with 100% transit insurance until signature-verified delivery.'
  },
  {
    question: 'What is the return and exchange policy?',
    answer:
      'Unworn creations in original condition with intact tags and certificates may be exchanged or returned within 14 days of delivery. Bespoke commissions and engraved pieces are final sale.'
  },
  {
    question: 'How can I schedule a private salon viewing or bespoke consultation?',
    answer:
      'Our gemologists welcome private appointments at our New Delhi, Mumbai, and Jaipur salons, as well as virtual atelier viewings. Reach our Direct Concierge at +91 (011) 4567 8900.'
  }
];

@Component({
  selector: 'app-account-support',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './account-support.component.html',
  styleUrls: ['../account-sections.css', './account-support.component.css']
})
export class AccountSupportComponent {
  @Output() navigate = new EventEmitter<AccountSection>();

  readonly faqs = SUPPORT_FAQS;
  readonly expandedIndex = signal<number | null>(0);

  toggleFaq(index: number): void {
    this.expandedIndex.update((current) => (current === index ? null : index));
  }
}
