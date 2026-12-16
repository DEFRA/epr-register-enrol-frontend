// The accreditation's planned tonnage bands. RA-697: an in-year tonnage band
// upgrade requests one of the same bands.
export const TONNAGE_OPTIONS = ['UpTo500', 'UpTo5000', 'UpTo10000', 'Over10000']

// A band the frontend doesn't know is shown as the backend sent it.
export const tonnageBandLabel = (t, band) =>
  TONNAGE_OPTIONS.includes(band) ? t(`pages.tonnage.options.${band}`) : band
