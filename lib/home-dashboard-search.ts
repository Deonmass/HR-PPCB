import 'server-only';

import type { MenuPermission } from './auth-types';
import { listVehicules } from './charroi-store';
import { listContractants } from './contractants-store';
import { orgSearchText } from './organigramme';
import { readEmployees } from './employees-json-store';
import type { HomeSearchResponse, HomeSearchResult } from './home-dashboard-types';
import { canPerformAction } from './permission-check';
import { canViewTimesheetModule } from './timesheet-permissions';
import { readProjects } from './projects-store';
import { readTravelHistory } from './travel-history-store';

function can(menus: MenuPermission[], menuId: string): boolean {
  return canPerformAction(menus, menuId, 'view');
}

function scoreMatch(query: string, ...fields: string[]): number {
  const q = orgSearchText(query);
  if (!q) return 0;
  let best = 0;
  for (const field of fields) {
    const f = orgSearchText(field);
    if (!f) continue;
    if (f === q) best = Math.max(best, 100);
    else if (f.startsWith(q)) best = Math.max(best, 85);
    else if (f.includes(q)) best = Math.max(best, 65);
    else {
      const tokens = q.split(/\s+/).filter(Boolean);
      if (tokens.length > 1 && tokens.every((t) => f.includes(t))) best = Math.max(best, 55);
    }
  }
  return best;
}

function moduleShortcuts(menus: MenuPermission[]): Array<{
  title: string;
  subtitle: string;
  href: string;
  menuIds: string[];
}> {
  const all = [
    { title: 'Rapport', subtitle: 'Hub des rapports RH', href: '/rapport', menuIds: ['exco.rapport'] },
    { title: 'EXCO', subtitle: 'Rapport mensuel ExCo', href: '/exco', menuIds: ['exco.rapport'] },
    { title: 'Employés', subtitle: 'Liste des agents', href: '/employes', menuIds: ['employes.liste'] },
    { title: 'Organigramme', subtitle: 'Hiérarchie par line managers (entreprise, département, service)', href: '/employes/organigramme', menuIds: ['employes.organigramme', 'employes.liste'] },
    { title: 'Cas disciplinaires', subtitle: 'Demandes d’explication et sanctions des agents PPC', href: '/employes/discipline', menuIds: ['employes.discipline'] },
    { title: 'Dépendants', subtitle: 'Bénéficiaires médicaux', href: '/employes/dependants', menuIds: ['employes.dependants'] },
    { title: 'Classification des postes', subtitle: 'Grille Hay, Paterson, recrutement et mouvements', href: '/employes/classification', menuIds: ['employes.classification', 'employes.postes', 'employes.recrutement', 'employes.mouvements'] },
    { title: 'Poste', subtitle: 'Effectifs PPC et Capital HR selon la classification', href: '/employes/postes/effectifs', menuIds: ['employes.classification', 'employes.postes', 'employes.liste', 'employes.contractants'] },
    { title: 'Recrutement', subtitle: 'Replacements et nouveaux postes', href: '/employes/recrutement', menuIds: ['employes.recrutement'] },
    { title: 'Training', subtitle: 'Formations et compétences', href: '/training', menuIds: ['training'] },
    { title: 'Santé', subtitle: 'Fiche journalière des pathologies', href: '/sante/dashboard', menuIds: ['sante.dashboard', 'sante'] },
    { title: 'Santé — Données', subtitle: 'Registre des cas et traitements', href: '/sante/donnees', menuIds: ['sante.donnees', 'sante'] },
    { title: 'Congé maladie', subtitle: 'Sick leave vs attestation médicale', href: '/sante/conge-maladie', menuIds: ['sante.conge-maladie', 'sante'] },
    { title: 'Offres', subtitle: 'Offres d’emploi', href: '/employes/offres', menuIds: ['employes.offres'] },
    { title: 'Mouvements', subtitle: 'Mutations et affectations', href: '/employes/mouvements', menuIds: ['employes.mouvements'] },
    { title: 'Contractants', subtitle: 'Entreprises et personnel contractant', href: '/employes/contractants', menuIds: ['employes.contractants'] },
    { title: 'Check documents', subtitle: 'Conformité documentaire', href: '/check-documents', menuIds: ['employes.check-documents'] },
    { title: 'Documents', subtitle: 'Hub documents RH', href: '/documents', menuIds: ['travel.historique', 'documents.rrf', 'documents.entetes', 'documents.exit', 'documents.reponse-demission', 'documents.confirmation-letter', 'documents.newcomer', 'documents.contrat-standard', 'documents.contrat-bail', 'documents.composition-familiale', 'documents.mouvement-travailleur', 'travel.mission.kinshasa', 'travel.mission.zamba', 'travel.mission.zamba-consultant', 'travel.mission.lubudi'] },
    { title: 'RRF', subtitle: 'Recruitment Requisition', href: '/documents/rrf', menuIds: ['documents.rrf'] },
    { title: 'Entête', subtitle: 'Papiers à lettre', href: '/documents/entetes', menuIds: ['documents.entetes'] },
    { title: 'Exit forms', subtitle: 'Documents de sortie', href: '/documents/exit', menuIds: ['documents.exit'] },
    { title: 'Réponse démission', subtitle: 'Lettre de réponse et préavis', href: '/documents/reponse-demission', menuIds: ['documents.reponse-demission'] },
    { title: 'Lettre de confirmation', subtitle: 'Confirmation après période d’essai', href: '/documents/lettre-confirmation', menuIds: ['documents.confirmation-letter'] },
    { title: 'Contrat standard', subtitle: 'Contrat CDD/CDI', href: '/documents/contrat-standard', menuIds: ['documents.contrat-standard'] },
    { title: 'Contrat de bail', subtitle: 'Accord d’hébergement village', href: '/documents/contrat-bail', menuIds: ['documents.contrat-bail'] },
    { title: 'Politique', subtitle: 'Politiques RH de référence', href: '/politique', menuIds: ['politique.longs-etats', 'politique.convention-collective', 'politique.heures-sup', 'politique.paie', 'politique.village', 'politique.code-conduite', 'politique.code-ethique', 'politique.manuco', 'politique.aide-medicale', 'politique.voyages', 'politique.alcool', 'politique.harcelement', 'politique.exploitation', 'politique.cas-disciplinaires'] },
    { title: 'Longs états de service', subtitle: 'Récompense d’ancienneté', href: '/politique/longs-etats-de-service', menuIds: ['politique.longs-etats'] },
    { title: 'Convention collective', subtitle: 'Clauses et résumés', href: '/politique/convention-collective', menuIds: ['politique.convention-collective'] },
    { title: 'Politique heures supplémentaires', subtitle: 'Finale oct. 25', href: '/politique/heures-supplementaires', menuIds: ['politique.heures-sup'] },
    { title: 'SMIG & simulation de paie', subtitle: 'SMIG RDC et bulletin indicatif', href: '/politique/paie', menuIds: ['politique.paie'] },
    { title: 'Politique Village', subtitle: 'Attribution des maisons', href: '/politique/doc/village', menuIds: ['politique.village'] },
    { title: 'Code de bonne conduite', subtitle: 'Règles de comportement', href: '/politique/doc/code-conduite', menuIds: ['politique.code-conduite'] },
    { title: 'Code d’éthique des affaires', subtitle: 'Business ethics', href: '/politique/doc/code-ethique', menuIds: ['politique.code-ethique'] },
    { title: 'Règlement Manuco', subtitle: 'Règlement intérieur', href: '/politique/doc/manuco', menuIds: ['politique.manuco'] },
    { title: 'Aide médicale', subtitle: 'Medical Aid Policy', href: '/politique/doc/aide-medicale', menuIds: ['politique.aide-medicale'] },
    { title: 'Politique de voyage', subtitle: 'Travel Policy', href: '/politique/doc/voyages', menuIds: ['politique.voyages'] },
    { title: 'Politique cellphone', subtitle: 'Grille airtime et plafond mensuel', href: '/politique/cellphone', menuIds: ['politique.cellphone'] },
    { title: 'Alcool et substances', subtitle: 'Substance abuse policy', href: '/politique/doc/alcool', menuIds: ['politique.alcool'] },
    { title: 'Politique harcèlement', subtitle: 'Harassment policy', href: '/politique/doc/harcelement', menuIds: ['politique.harcelement'] },
    { title: 'Politique d’exploitation', subtitle: 'Règles d’exploitation des sites', href: '/politique/doc/exploitation', menuIds: ['politique.exploitation'] },
    { title: 'Gestion des cas disciplinaires', subtitle: 'Procédure disciplinaire', href: '/politique/doc/cas-disciplinaires', menuIds: ['politique.cas-disciplinaires'] },
    { title: 'Newcomer', subtitle: 'Pack intégration newcomer', href: '/documents/newcomer', menuIds: ['documents.newcomer'] },
    { title: 'Voyages', subtitle: 'Historique missions', href: '/documents-voyage/historique', menuIds: ['travel.historique'] },
    { title: 'Gestion de voyage', subtitle: 'Protocol — coûts et fréquences', href: '/protocol/voyages', menuIds: ['protocol.voyages'] },
    { title: 'Établir voyage', subtitle: 'Cash request / dossier', href: '/documents-voyage/etablir', menuIds: ['travel.etablir'] },
    { title: 'Ordre de mission', subtitle: 'Registre par site KN / ZA / ZC / LU', href: '/documents-voyage/document/mission-order', menuIds: ['travel.etablir', 'travel.mission.kinshasa', 'travel.mission.zamba', 'travel.mission.zamba-consultant', 'travel.mission.lubudi'] },
    { title: 'Attestation de service', subtitle: 'Génération attestations', href: '/documents-voyage/attestation-services', menuIds: ['travel.attestation'] },
    { title: 'Attestation de congé', subtitle: 'Employé, signataire, période', href: '/documents/attestation-conge', menuIds: ['documents.attestation-conge'] },
    { title: 'Attestation de résidence', subtitle: 'Employé, signataire, adresse', href: '/documents/attestation-residence', menuIds: ['documents.attestation-residence'] },
    { title: 'Déclaration de composition familiale', subtitle: 'Formulaire CNSS F6', href: '/documents/composition-familiale', menuIds: ['documents.composition-familiale'] },
    { title: 'Déclaration de mouvement de travailleur', subtitle: 'Formulaire ONEM DMT', href: '/documents/mouvement-travailleur', menuIds: ['documents.mouvement-travailleur'] },
    { title: 'Projets', subtitle: 'Dashboard projets', href: '/project/dashboard', menuIds: ['project.dashboard'] },
    { title: 'CSR', subtitle: 'Projets CSR', href: '/project/csr', menuIds: ['project.projects'] },
    { title: 'Cahier de charges', subtitle: 'Projets Cahier de charges', href: '/project/cahier-de-charges', menuIds: ['project.projects'] },
    { title: 'Véhicules', subtitle: 'Charroi automobile', href: '/charroi-automobile/vehicules', menuIds: ['charroi.vehicules', 'charroi'] },
    { title: 'Achats véhicules', subtitle: 'Commandes charroi', href: '/charroi-automobile/achats', menuIds: ['charroi.achats', 'charroi'] },
    { title: 'Voyage par route', subtitle: 'Demandes et voyages charroi', href: '/charroi-automobile/voyages', menuIds: ['charroi.voyages', 'charroi'] },
    { title: 'Factures', subtitle: 'Suivi factures fournisseurs', href: '/factures-fournisseurs/factures', menuIds: ['factures.fournisseur.factures'] },
    { title: 'SOA', subtitle: 'Statement of account', href: '/factures-fournisseurs/soa', menuIds: ['factures.fournisseur.soa'] },
    { title: 'Village — Maisons', subtitle: 'Affectations village', href: '/village/maisons', menuIds: ['village.maisons'] },
    { title: 'Guest house', subtitle: 'Réservations guest house', href: '/village/guest-house', menuIds: ['village.guest-house'] },
    { title: 'Heures supplémentaires', subtitle: 'Timesheet OT', href: '/heures-supplementaires', menuIds: ['employes.heures'] },
    { title: 'Congé', subtitle: 'Planning journalier et soldes', href: '/employes/conge', menuIds: ['employes.conge'] },
    { title: 'Airtime', subtitle: 'Numéros, quota et renouvellement', href: '/employes/airtime', menuIds: ['employes.airtime'] },
    { title: 'Utilisateurs', subtitle: 'Comptes application', href: '/parametres/utilisateurs', menuIds: ['settings.utilisateurs'] },
    { title: 'Permissions', subtitle: 'Droits d’accès', href: '/parametres/permissions', menuIds: ['settings.permissions'] },
    { title: 'Départements', subtitle: 'Référentiel RH', href: '/parametres/departements', menuIds: ['settings.departements'] },
    { title: 'Centres de coût', subtitle: 'Référentiel finance', href: '/parametres/centres-de-cout', menuIds: ['settings.centres'] },
  ];
  return all.filter((item) => {
    if (item.href === '/heures-supplementaires') return canViewTimesheetModule(menus);
    return item.menuIds.some((id) => can(menus, id));
  });
}

/** Recherche globale accueil (modules + données métier selon permissions). */
export async function searchHome(
  menus: MenuPermission[],
  queryRaw: string,
  limit = 20,
): Promise<HomeSearchResponse> {
  const query = queryRaw.trim();
  if (query.length < 1) {
    return { query, results: [] };
  }

  const scored: Array<HomeSearchResult & { score: number }> = [];

  for (const mod of moduleShortcuts(menus)) {
    const score = scoreMatch(query, mod.title, mod.subtitle, mod.href);
    if (score > 0) {
      scored.push({
        id: `mod-${mod.href}`,
        type: 'module',
        title: mod.title,
        subtitle: mod.subtitle,
        href: mod.href,
        meta: 'Module',
        score: score + 5,
      });
    }
  }

  if (can(menus, 'employes.liste')) {
    try {
      const employees = await readEmployees();
      const departments = new Set<string>();
      const postes = new Set<string>();
      for (const e of employees) {
        if (e.departement) departments.add(e.departement);
        if (e.jobTitle) postes.add(e.jobTitle);
        const score = scoreMatch(
          query,
          e.nom,
          e.matricule,
          e.departement,
          e.jobTitle,
          e.localisation,
        );
        if (score >= 55) {
          scored.push({
            id: `emp-${e.matricule}`,
            type: 'employee',
            title: e.nom,
            subtitle: [e.matricule, e.jobTitle, e.departement].filter(Boolean).join(' · '),
            href: `/employes?fiche=${encodeURIComponent(e.matricule)}`,
            meta: 'Employé',
            score,
          });
        }
      }
      for (const dept of departments) {
        const score = scoreMatch(query, dept);
        if (score >= 65) {
          scored.push({
            id: `dept-${dept}`,
            type: 'page',
            title: dept,
            subtitle: 'Département',
            href: '/employes',
            meta: 'Département',
            score,
          });
        }
      }
      for (const poste of postes) {
        const score = scoreMatch(query, poste);
        if (score >= 75) {
          scored.push({
            id: `poste-${poste}`,
            type: 'page',
            title: poste,
            subtitle: 'Poste',
            href: '/employes',
            meta: 'Poste',
            score,
          });
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (can(menus, 'employes.contractants')) {
    try {
      const contractants = await listContractants();
      const departments = new Set<string>();
      const postes = new Set<string>();
      for (const c of contractants) {
        const companyScore = scoreMatch(query, c.denomination, c.typeService);
        if (companyScore >= 55) {
          scored.push({
            id: `ctr-${c.id}`,
            type: 'page',
            title: c.denomination,
            subtitle: c.typeService || 'Société contractante',
            href: `/employes/contractants?id=${encodeURIComponent(c.id)}`,
            meta: 'Contractant',
            score: companyScore,
          });
        }
        for (const emp of c.employees) {
          if (emp.dateSortie) continue;
          if (emp.departement) departments.add(emp.departement);
          if (emp.fonction) postes.add(emp.fonction);
          const score = scoreMatch(query, emp.nom, emp.fonction, emp.departement, emp.matriculePpc, c.denomination);
          if (score >= 55) {
            scored.push({
              id: `ctre-${c.id}-${emp.id}`,
              type: 'employee',
              title: emp.nom,
              subtitle: [emp.fonction, emp.departement, c.denomination].filter(Boolean).join(' · '),
              href: `/employes/contractants?tab=employes&fiche=${encodeURIComponent(`${c.id}:${emp.id}`)}`,
              meta: 'Contractant',
              score,
            });
          }
        }
      }
      for (const dept of departments) {
        const score = scoreMatch(query, dept);
        if (score >= 65) {
          scored.push({
            id: `dept-c-${dept}`,
            type: 'page',
            title: dept,
            subtitle: 'Département',
            href: '/employes/contractants?tab=employes',
            meta: 'Département',
            score,
          });
        }
      }
      for (const poste of postes) {
        const score = scoreMatch(query, poste);
        if (score >= 75) {
          scored.push({
            id: `poste-c-${poste}`,
            type: 'page',
            title: poste,
            subtitle: 'Poste',
            href: '/employes/contractants?tab=employes',
            meta: 'Poste',
            score,
          });
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (can(menus, 'charroi.vehicules') || can(menus, 'charroi')) {
    try {
      const vehicles = await listVehicules();
      for (const v of vehicles) {
        const score = scoreMatch(
          query,
          v.plaque,
          v.marque,
          v.type,
          v.user,
          v.departement,
          v.numeroChassis,
          String(v.numero ?? ''),
        );
        if (score >= 55) {
          scored.push({
            id: `veh-${v.id}`,
            type: 'vehicle',
            title: `${v.marque || 'Véhicule'} ${v.type || ''}`.trim(),
            subtitle: [v.plaque, v.user, v.departement].filter(Boolean).join(' · '),
            href: '/charroi-automobile/vehicules',
            meta: 'Véhicule',
            score,
          });
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (can(menus, 'project.projects') || can(menus, 'project.dashboard')) {
    try {
      const data = await readProjects();
      for (const p of data.projects) {
        const score = scoreMatch(
          query,
          p.name || '',
          p.secteur || '',
          p.statut || '',
          p.lieu || '',
          p.responsable || '',
          String(p.numero ?? ''),
        );
        if (score >= 55) {
          scored.push({
            id: `prj-${p.id || p.numero || p.name}`,
            type: 'project',
            title: p.name || `Projet ${p.numero ?? ''}`,
            subtitle: [p.secteur, p.statut, p.lieu].filter(Boolean).join(' · '),
            href: '/project/projects',
            meta: 'Projet',
            score,
          });
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (can(menus, 'travel.historique')) {
    try {
      const travel = await readTravelHistory();
      for (const row of travel.rows.slice(0, 500)) {
        const score = scoreMatch(
          query,
          row.employee,
          row.ref,
          row.department,
          row.travelDates,
        );
        if (score >= 55) {
          scored.push({
            id: `travel-${row.recordId || row.ref || row.rowIndex}`,
            type: 'travel',
            title: row.employee || row.ref || 'Mission',
            subtitle: [row.ref, row.department, row.travelDates].filter(Boolean).join(' · '),
            href: '/documents-voyage/historique',
            meta: 'Voyage',
            score,
          });
        }
      }
    } catch {
      /* ignore */
    }
  }

  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'fr'));
  const results = scored.slice(0, limit).map(({ score: _s, ...rest }) => rest);
  return { query, results };
}
