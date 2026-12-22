/**
 * src/domain/security/index.ts
 *
 * Barrel exports for RozdelMúdro v3 Firestore Security Rule Evaluator & Structural Auditor.
 */

export {
  FirestoreRuleSimulator,
  evaluateFirestoreRule,
  normalizeFirestoreDocPath,
  verifyFirestoreRulesTextInvariants,
  type RuleAuthContext,
  type RuleEvalRequest,
  type RuleEvaluationResult,
  type RuleOperation,
  type RulesStructuralAuditResult,
} from './firestoreRuleEvaluator';
