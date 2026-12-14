import { emptyEmployeeHrProfile, type Employee } from './types';
import type { Dependant } from './dependants-types';

export function dependantAsTravelEmployee(dependant: Dependant, parent?: Pick<Employee, 'departement' | 'centreCout' | 'nom'>): Employee {
  const ownMatricule = dependant.ownMatricule?.trim();
  return {
    ...emptyEmployeeHrProfile(),
    matricule: ownMatricule || `DEP-${dependant.id}`,
    nom: dependant.nom.trim(),
    departement: parent?.departement?.trim() || dependant.departement || '',
    jobTitle: dependant.statut?.trim() || 'Dépendant',
    localisation: dependant.localisation || '',
    grade: '',
    documents: {},
    centreCout: parent?.centreCout?.trim() || '',
    company: dependant.employeNom?.trim() || parent?.nom?.trim() || '',
  };
}

export function isTravelDependantMatricule(matricule: string): boolean {
  return matricule.trim().toUpperCase().startsWith('DEP-');
}
