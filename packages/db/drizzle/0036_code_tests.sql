-- Programming exercises graded by hidden tests (answer kind code_tests).
ALTER TABLE "assessment_items" DROP CONSTRAINT IF EXISTS "assessment_items_kind_chk";
--> statement-breakpoint
ALTER TABLE "assessment_items" ADD CONSTRAINT "assessment_items_kind_chk" CHECK ("answer_kind" IN ('lean_proof','sympy_value','code_tests'));
