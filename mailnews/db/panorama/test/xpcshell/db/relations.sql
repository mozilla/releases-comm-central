-- These id values are deliberately out-of-order. It shouldn't matter.
INSERT INTO folders (id, parent, name) VALUES
  (3, NULL, 'grandparent'),
  (6, 3, 'parent'),
  (4, 6, 'child'),
  (1, 4, 'grandchild'),
  (2, 6, 'siblîng'),
  (5, NULL, 'other root'),
  (7, 5, 'other child');
