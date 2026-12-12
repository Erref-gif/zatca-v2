/**
 * Multi-standard and multi-language architecture for FatoraCheck.
 * Currently active: Saudi Arabia (ZATCA) and Arabic.
 * Prepared for future expansion: UAE, PEPPOL, English, French (inactive by default).
 */

export const SUPPORTED_COUNTRIES = [
  { id: 'SA', name: 'السعودية (ZATCA)', active: true },
  { id: 'AE', name: 'الإمارات (FTA)', active: false }, // Future expansion
  { id: 'PEPPOL', name: 'أوروبا (PEPPOL BIS 3.0)', active: false }, // Future expansion
];

export const SUPPORTED_LANGUAGES = [
  { id: 'ar', name: 'العربية', active: true },
  { id: 'en', name: 'English', active: false }, // Future expansion
  { id: 'fr', name: 'Français', active: false }, // Future expansion
];

export const CURRENT_COUNTRY = 'SA';
export const CURRENT_LANG = 'ar';
