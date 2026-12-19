const DEMO_INSTITUTION_NAME = /^Demo Institution v2 \([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\)$/;

export function displayInstitutionName(name: string): string {
  return DEMO_INSTITUTION_NAME.test(name) ? "Demo Institution" : name;
}
