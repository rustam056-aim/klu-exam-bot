// Every request (page, files, /api/...) goes to the Worker as it is, and its answer comes back as it is.
export const onRequest = ({ request, env }) => env.APP.fetch(request)
