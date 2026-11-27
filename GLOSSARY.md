# Alerte de pouvoirs

Prévient l'utilisateur de Claude Code quand un plugin installé gagne ou modifie des pouvoirs.

## Language

**Mod**:
Un plugin dont le code s'exécute à l'intérieur de Claude Code et peut en modifier le comportement.

**Pouvoir**:
Tout élément déclaré ou détecté qui permet à un plugin d'observer, de modifier ou d'exécuter quelque chose. Il indique ce que le plugin peut faire, sans prouver qu'il le fait ni qu'il est dangereux.
_Avoid_: permission, risque, menace

**Relevé**:
La liste des pouvoirs d'un plugin à un moment donné.
_Avoid_: scan, audit

**Alerte**:
Le message qui signale qu'un pouvoir a été ajouté ou modifié depuis le relevé précédent. Un retrait ne produit pas d'alerte.
_Avoid_: blocage, verdict
