from django.urls import path

from . import quizzes, views as v

urlpatterns = [
    path('teacher/question-bank', quizzes.save_bank_question),
    path('teacher/quizzes', quizzes.teacher_quizzes),
    path('teacher/quizzes/<int:pk>/results', quizzes.teacher_quiz_results),
    path('teacher/quizzes/<int:pk>/history', quizzes.teacher_quiz_history),
    path('student/quizzes/<int:pk>/start', quizzes.start_attempt),
    path('teacher/attempts/<int:pk>/review', quizzes.review_attempt),
    path('student/quizzes', quizzes.student_quizzes),
    path('student/quizzes/<int:pk>/attempts', quizzes.submit_attempt),
    path('auth/csrf', v.csrf),
    path('auth/login', v.login_view),
    path('auth/logout', v.logout_view),
    path('auth/me', v.me),
    path('auth/cabinet-visit', v.first_cabinet_visit),

    path('admin/staff-roles', v.staff_roles),
    path('admin/staff-roles/<int:pk>', v.staff_role_detail),
    path('admin/options', v.workspace_options),
    path('admin/users', v.admin_users),
    path('admin/users/<int:pk>', v.admin_user_detail),
    path('admin/users/<int:pk>/revoke-sessions', v.admin_user_revoke),
    path('admin/groups', v.admin_groups),
    path('admin/audit', v.admin_audit),
    path('admin/courses', v.admin_courses),
    path('admin/courses/<int:pk>', v.admin_course_detail),
    path('admin/courses/<int:pk>/publish', v.admin_course_publish),
    path('admin/courses/<int:course_id>/modules', v.admin_modules),
    path('admin/modules/<int:module_id>/lessons', v.admin_lessons),
    path('admin/lessons/<int:pk>', v.admin_lesson_detail),
    path('admin/lessons/<int:lesson_id>/assignments', v.admin_assignments),
    path('admin/enrollments', v.admin_enrollments),
    path('admin/enrollments/<int:pk>', v.admin_enrollment_detail),

    path('student/dashboard', v.student_dashboard),
    path('student/courses/<int:pk>', v.student_course),
    path('lessons/<int:pk>', v.lesson_detail),
    path('lessons/<int:pk>/progress', v.lesson_progress),
    path('lessons/<int:pk>/complete', v.lesson_complete),
    path('assignments/<int:pk>/draft', v.assignment_draft),
    path('assignments/<int:pk>/submit', v.assignment_submit),

    path('submissions/<int:pk>', v.submission_detail),
    path('submissions/<int:pk>/take', v.submission_take),
    path('submissions/<int:pk>/review', v.submission_review),
    path('files/<int:pk>', v.file_download),

    path('teacher/queue', v.teacher_queue),
    path('teacher/students', v.teacher_students),

]
