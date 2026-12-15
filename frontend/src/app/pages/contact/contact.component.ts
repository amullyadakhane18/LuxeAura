import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';

@Component({
  selector: 'app-contact',
  standalone: true,
  imports: [CommonModule, RouterModule, ReactiveFormsModule],
  templateUrl: './contact.component.html',
  styleUrl: './contact.component.css'
})
export class ContactComponent {
  private readonly fb = inject(FormBuilder);

  readonly isSubmitted = signal<boolean>(false);
  readonly isLoading = signal<boolean>(false);

  readonly contactForm: FormGroup = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    phone: ['', [Validators.required, Validators.pattern(/^[0-9+() -]{10,16}$/)]],
    salon: ['New Delhi · The Chanakya'],
    subject: ['Bespoke High Jewellery Inquiry'],
    message: ['', [Validators.required, Validators.minLength(10)]]
  });

  get nameControl() { return this.contactForm.get('name'); }
  get emailControl() { return this.contactForm.get('email'); }
  get phoneControl() { return this.contactForm.get('phone'); }
  get messageControl() { return this.contactForm.get('message'); }

  onSubmit(): void {
    if (this.contactForm.invalid) {
      this.contactForm.markAllAsTouched();
      return;
    }

    this.isLoading.set(true);
    setTimeout(() => {
      this.isLoading.set(false);
      this.isSubmitted.set(true);
    }, 1000);
  }

  resetForm(): void {
    this.contactForm.reset({
      salon: 'New Delhi · The Chanakya',
      subject: 'Bespoke High Jewellery Inquiry'
    });
    this.isSubmitted.set(false);
  }
}
