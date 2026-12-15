export interface CustomerUser {
  id?: string;
  _id?: string;
  name: string;
  email: string;
  mobile: string;
  isEmailVerified?: boolean;
  isActive?: boolean;
  createdAt?: string;
}

export interface RegisterRequest {
  name: string;
  email: string;
  mobile: string;
  password: string;
}

export interface RegisterResponse {
  success: boolean;
  message: string;
  user?: CustomerUser;
}

export interface VerifyEmailOtpRequest {
  email: string;
  otp: string;
}

export interface VerifyEmailOtpResponse {
  success: boolean;
  message: string;
  user?: CustomerUser;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  success: boolean;
  message: string;
  token?: string;
  user?: CustomerUser;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ApiBasicResponse {
  success: boolean;
  message: string;
}

export interface VerifyResetOtpRequest {
  email: string;
  otp: string;
}

export interface VerifyResetOtpResponse {
  success: boolean;
  message: string;
  resetToken?: string;
}

export interface ResetPasswordRequest {
  email: string;
  resetToken: string;
  newPassword: string;
}

export interface ProfileResponse {
  success: boolean;
  message: string;
  user?: CustomerUser;
}
