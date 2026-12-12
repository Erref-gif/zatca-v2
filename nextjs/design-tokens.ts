/**
 * FatoraCheck semantic color tokens.
 * Keep every UI color literal here; CSS consumes the variables injected by RootLayout.
 * Usage guidance: about 60% white/light-gray surfaces, 30% typography and structure,
 * and up to 10% emerald confirmation accents. Emerald is reserved for successful actions.
 */
export const designTokens = {
  colors: {
    primary: '#0B1F3A', // Navy: headings, navigation, and primary actions.
    accent: '#10B981', // Emerald: successful confirmation action only.

    surface: '#FFFFFF', // Main cards, inputs, and header.
    page: '#F8FAFC', // Large, low-saturation page background.
    border: '#E2E8F0', // Card borders and separators.

    text: '#334155', // Body copy and labels.
    muted: '#64748B', // Secondary descriptions and footer copy.

    success: '#059669', // Success badge/message text and outline.
    successSurface: '#ECFDF5', // Success badge/message background.
    error: '#DC2626', // Red for errors and rejected invoices.
    errorSurface: '#FEF2F2', // Light red for error surface.
    warning: '#D97706', // Warning message text and outline.
    warningSurface: '#FFFBEB', // Warning message background.
    info: '#2563EB', // Informational badge/message text and outline.
    infoSurface: '#EFF6FF', // Informational badge/message background.
  },
} as const;

export const cssColorVariables = {
  '--color-primary': designTokens.colors.primary,
  '--color-accent': designTokens.colors.accent,
  '--color-surface': designTokens.colors.surface,
  '--color-page': designTokens.colors.page,
  '--color-border': designTokens.colors.border,
  '--color-text': designTokens.colors.text,
  '--color-muted': designTokens.colors.muted,
  '--color-success': designTokens.colors.success,
  '--color-success-surface': designTokens.colors.successSurface,
  '--color-error': designTokens.colors.error,
  '--color-error-surface': designTokens.colors.errorSurface,
  '--color-warning': designTokens.colors.warning,
  '--color-warning-surface': designTokens.colors.warningSurface,
  '--color-info': designTokens.colors.info,
  '--color-info-surface': designTokens.colors.infoSurface,
} satisfies Record<string, string>;
