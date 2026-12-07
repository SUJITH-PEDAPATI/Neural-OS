import { TaskDetail } from "@/components/task-detail";

export default function TaskDetailPage({ params }: { params: { taskId: string } }) {
  return <TaskDetail taskId={params.taskId}/>;
}
