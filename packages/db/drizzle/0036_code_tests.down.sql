DELETE FROM "assessment_items" WHERE "answer_kind" = 'code_tests';
ALTER TABLE "assessment_items" DROP CONSTRAINT IF EXISTS "assessment_items_kind_chk";
ALTER TABLE "assessment_items" ADD CONSTRAINT "assessment_items_kind_chk" CHECK ("answer_kind" IN ('lean_proof','sympy_value'));
