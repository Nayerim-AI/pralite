import { useLocalSearchParams } from "expo-router";
import { GoalDetail } from "@/components/GoalDetail";

export default function GoalDetailScreen() {
  const { goalId } = useLocalSearchParams<{ goalId: string }>();
  return <GoalDetail goalId={goalId} />;
}
