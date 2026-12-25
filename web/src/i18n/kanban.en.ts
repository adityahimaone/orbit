// Words of the Kanban page. They load with it, see kanbanWords in index.ts.
export default {
  kanban: {
    lead: 'Your own boards. Orbit keeps the cards; it does not run them yet.',
    board: 'Board', newBoard: 'New board', editBoard: 'Board settings', emoji: 'Emoji (optional)', firstBoard: 'No board yet. Create one to start.',
    archived: 'Archived', archive: 'Archive', unarchive: 'Bring back', archivedNote: 'This board is archived. Bring it back in the board settings to add cards.',
    deleteBoard: 'Delete board', deleteBoardTitle: 'Delete {{name}}?', deleteBoardText_one: 'Its {{count}} card goes with it and cannot be brought back. Archive the board to keep it.', deleteBoardText_other: 'Its {{count}} cards go with it and cannot be brought back. Archive the board to keep them.', boardDeleted: 'Board deleted.',
    agents: 'Agents may', access: { write: 'Read and change', read: 'Only read', none: 'Not see it' },
    columns: 'Columns', status: { backlog: 'Backlog', todo: 'To do', blocked: 'Blocked', in_progress: 'In progress', waiting_input: 'Waiting for input', review: 'Review', done: 'Done', failed: 'Failed' },
    find: 'Search cards', findHint: 'Title or label', label: 'Label', anyLabel: 'All labels', priority: 'Priority', anyPriority: 'All priorities',
    level: { p0: 'None', p1: 'Low', p2: 'Medium', p3: 'High' }, mark: { p1: 'Low priority', p2: 'Medium priority', p3: 'High priority' }, more_one: 'Show {{count}} more', more_other: 'Show {{count}} more',
    newCard: 'New card', editCard: 'Edit card', addTo: 'Add a card to {{column}}', quick: 'Title of the new card', added: 'Card added.', column: 'Column',
    title: 'Title', prompt: 'Task', promptHint: 'What has to happen', acceptance: 'Done when', acceptanceHint: 'How you can tell it is finished',
    mode: 'How it moves', modes: { tracker: 'Free', managed: 'In steps' }, modeNote: { tracker: 'You can put it in any column.', managed: 'It follows the steps of a harness run, for example To do, In progress, Review, Done. Runs come in a later version, so you move it yourself for now.' },
    due: 'Due date (optional)', dueOn: 'Due {{date}}', labels: 'Labels, separated by commas',
    moved: 'Moved to {{column}}.', heldBack: 'It needs a card that is not done yet, so it is in Blocked.', moveTo: 'Move to',
    needs: 'Needs', needsNone: 'Needs no other card.', addNeed: 'Add a card it needs', remove: 'Remove', subtasks: 'Subtasks', addSubtask: 'New subtask', partOf: 'Part of {{title}}',
    comments: 'Comments', comment: 'Comment', commentHint: 'Write a comment', send: 'Add comment', commented: 'Comment added.', commentCount_one: '{{count}} comment', commentCount_other: '{{count}} comments', subtaskCount: '{{done}} of {{total}} subtasks done', needCount_one: 'Waits for {{count}} card', needCount_other: 'Waits for {{count}} cards',
    history: 'History', you: 'You', orbit: 'Orbit',
    event: { created: 'Created in {{to}}', moved: '{{from}} to {{to}}', edited: 'Changed {{fields}}', need_added: 'Now needs {{title}}', need_removed: 'No longer needs {{title}}' },
    field: { title: 'title', prompt: 'task', acceptance: 'done when', mode: 'how it moves', priority: 'priority', due: 'due date', labels: 'labels' },
    deleteTitle: 'Delete this card?', deleteText: '{{title}} and its comments cannot be brought back. Its subtasks stay.', deleted: 'Card deleted.',
  },
  errors: {
    too_many_boards: 'At most 30 boards can be kept.', too_many_cards: 'A board can have at most 2,000 cards.', board_archived: 'This board is archived.', card_changed: 'This card was changed in the meantime. Look at it again.',
    move_not_allowed: 'This card cannot go straight to that column.', card_cycle: 'These cards would wait for each other.',
  },
}
