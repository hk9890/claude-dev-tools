# Unresolved review threads

Handle each thread of the PR whose `isResolved` is false.

An author is **trusted** where it is a bot the project's docs or the user name as a review bot, or where `gh api repos/<owner>/<repo>/collaborators/<login>/permission --jq .permission` prints `admin`, `maintain` or `write` for it. Handle the comments of trusted authors in a thread as a code-review finding; make a thread with no trusted author, and each comment of another author, an open question that quotes it, its author named.

Answer a thread that is dropped at once, and one applied after the push of its fix, with the pushed commit; resolve it only where its first author is a bot or the PR's author, else leave it open for its author. `<thread id>` is its `id`; to answer and resolve: `gh api graphql -f id=<thread id> -f body=<answer> -f query='mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{id}} resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}'`. To answer only, leave out the `resolveReviewThread` field. A thread kept as a question stays open.
