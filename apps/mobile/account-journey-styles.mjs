import { ZANQELA_THEME } from '@noor/catalog/theme'

const { colors } = ZANQELA_THEME

// Account and return surfaces share the web storefront's customer palette.
export const accountJourneyStyles = {
  accountFormPanel: { marginTop: 18, padding: 16, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.surface },
  accountFieldLabel: { color: colors.ink, fontSize: 12, fontWeight: '700', marginTop: 12, marginBottom: 6 },
  accountInput: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: 9, backgroundColor: '#fbfcfe', color: colors.ink, paddingHorizontal: 13, paddingVertical: 11, fontSize: 14 },
  accountAction: { minHeight: 48, marginTop: 18, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  accountActionDisabled: { opacity: 0.55 },
  accountActionText: { color: colors.surface, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  accountSecondary: { minHeight: 44, marginTop: 6, paddingVertical: 10, paddingHorizontal: 8, justifyContent: 'center' },
  accountSecondaryText: { color: colors.primary, fontSize: 13, fontWeight: '700', lineHeight: 19, textAlign: 'center' },
  accountFeedback: { marginTop: 14, padding: 12, borderWidth: 1, borderColor: '#f0cbcb', borderRadius: 10, backgroundColor: '#fff3f3', color: '#9a2424', fontSize: 13, lineHeight: 19 },
  accountNotice: { marginTop: 14, padding: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.tint, color: colors.ink, fontSize: 13, lineHeight: 19 },
  returnToggle: { minHeight: 44, marginTop: 8, paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 9, justifyContent: 'center', backgroundColor: colors.surface },
  returnToggleText: { color: colors.primary, fontSize: 13, fontWeight: '700', lineHeight: 19 },
  returnPanel: { marginTop: 10, padding: 14, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.canvas },
  returnReasonInput: { minHeight: 96, textAlignVertical: 'top' },
  returnHelp: { color: colors.muted, fontSize: 12, lineHeight: 19, marginTop: 10 }
}
