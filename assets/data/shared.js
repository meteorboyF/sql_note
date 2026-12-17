// The shared dataset: every lesson runs on these six tables ("a small shop and its staff").
// Problems that do not define their own `schema` get this one (see SQ.add in site.js and verify.js).
// The quirks listed in QUIRKS are planted on purpose — lessons rely on them. Change data here only
// together with the expected outputs (tools/verify.js will tell you which ones broke).
SQ.SHARED = {
  tables: ['employees', 'customers', 'products', 'orders', 'order_items', 'events'],
  schema: `CREATE TABLE employees (
  emp_id     int PRIMARY KEY,
  name       text NOT NULL,
  dept       text,                 -- NULL = not assigned yet
  manager_id int,                  -- NULL = top of the company; 99 = a manager who left
  salary     int NOT NULL,
  hired_on   date NOT NULL
);
CREATE TABLE customers (
  customer_id int PRIMARY KEY,
  name        text NOT NULL,
  email       text,
  city        text,
  signup_date date NOT NULL
);
CREATE TABLE products (
  product_id int PRIMARY KEY,
  name       text NOT NULL,
  category   text NOT NULL,
  price      numeric(8,2)          -- current list price; NULL = not priced
);
CREATE TABLE orders (
  order_id    int PRIMARY KEY,
  customer_id int REFERENCES customers,   -- NULL = guest checkout
  ordered_at  timestamp NOT NULL,
  status      text NOT NULL               -- delivered, shipped, cancelled, returned
);
CREATE TABLE order_items (
  order_id   int REFERENCES orders,
  product_id int REFERENCES products,
  qty        int NOT NULL,
  unit_price numeric(8,2) NOT NULL,       -- price actually charged
  PRIMARY KEY (order_id, product_id)
);
CREATE TABLE events (
  event_id    int PRIMARY KEY,
  customer_id int REFERENCES customers,   -- NULL = anonymous visitor
  event_time  timestamp NOT NULL,
  event_type  text NOT NULL               -- visit, view, cart, purchase
);`,
  data: `INSERT INTO employees VALUES
 (1,'Ada','Exec',NULL,250000,'2015-03-01'), (2,'Ben','Eng',1,180000,'2016-06-15'), (3,'Cara','Sales',1,150000,'2017-01-10'),
 (4,'Dev','Eng',2,120000,'2018-04-02'), (5,'Eli','Eng',2,120000,'2019-09-23'), (6,'Fay','Eng',4,95000,'2021-02-01'),
 (7,'Gus','Eng',4,130000,'2020-08-17'), (8,'Hana','Sales',3,90000,'2020-07-07'), (9,'Ivan','Sales',3,90000,'2022-11-30'),
 (10,'Jo','Sales',3,70000,'2023-05-15'), (11,'Kim',NULL,2,65000,'2024-01-08'), (12,'Lou','Support',99,55000,'2019-12-01');
INSERT INTO customers VALUES
 (1,'Ana Silva','ana@shop.io','Lisbon','2024-01-03'), (2,'Ben Okafor','ben.o@mail.com','Lagos','2024-01-15'),
 (3,'Chen Wei','chen@shop.io','Shanghai','2024-01-20'), (4,'Dana Cruz',NULL,'Lisbon','2024-02-02'),
 (5,'Eve Martin','eve@mail.com','Paris','2024-02-14'), (6,'Finn Berg','finn@mail.com',NULL,'2024-02-28'),
 (7,'Gia Rossi','gia@shop.io','Rome','2024-03-05'), (8,'Hugo Lima','hugo@@mail','Lisbon','2024-03-18'),
 (9,'eve martin','Eve@Mail.com','Paris','2024-04-01'), (10,'Jon Park','jon@shop.io','Seoul','2024-04-10'),
 (11,'Kai Mori','kai@mail.com','Tokyo','2024-05-06'), (12,'Lena Vogt','lena@shop.io','Berlin','2024-06-01');
INSERT INTO products VALUES
 (1,'Laptop','Electronics',1200.00), (2,'Mouse','Electronics',25.00), (3,'Desk','Furniture',300.00), (4,'Chair','Furniture',150.00),
 (5,'Notebook','Stationery',5.00), (6,'Pen','Stationery',2.00), (7,'Monitor','Electronics',300.00), (8,'Lamp','Furniture',NULL);
INSERT INTO orders VALUES
 (101,1,'2024-01-05 10:15','delivered'), (102,2,'2024-01-16 09:00','delivered'), (103,1,'2024-01-28 18:40','delivered'),
 (104,3,'2024-02-03 12:00','delivered'), (105,1,'2024-02-10 08:30','cancelled'), (106,5,'2024-02-15 20:05','delivered'),
 (107,2,'2024-02-20 14:10','returned'),  (108,4,'2024-03-01 11:00','delivered'), (110,3,'2024-03-02 16:45','delivered'),
 (111,3,'2024-03-03 10:20','delivered'), (112,3,'2024-03-04 09:10','shipped'),   (113,6,'2024-03-10 13:30','delivered'),
 (114,3,'2024-03-10 19:00','delivered'), (116,7,'2024-03-22 15:00','cancelled'), (117,9,'2024-04-02 10:00','delivered'),
 (118,5,'2024-04-11 17:25','delivered'), (119,10,'2024-04-15 12:40','delivered'), (120,1,'2024-06-02 09:45','shipped'),
 (121,7,'2024-06-05 21:10','delivered'), (122,NULL,'2024-06-07 11:11','delivered');
INSERT INTO order_items VALUES
 (101,1,1,1100.00), (101,2,2,25.00), (102,5,10,5.00), (102,6,20,2.00), (103,3,1,300.00), (104,7,2,300.00), (105,1,1,1200.00),
 (106,4,4,150.00), (107,2,1,25.00), (108,1,1,1200.00), (108,2,1,25.00), (108,7,1,300.00), (110,5,5,5.00), (111,6,10,2.00),
 (112,4,1,150.00), (113,3,1,300.00), (113,4,2,150.00), (114,5,2,5.00), (116,7,1,300.00), (117,2,2,25.00), (118,1,1,1200.00),
 (119,6,5,2.00), (119,5,3,5.00), (120,3,1,320.00), (121,4,1,150.00), (122,2,1,25.00);
INSERT INTO events VALUES
 (1,1,'2024-01-05 09:50','visit'), (2,1,'2024-01-05 09:58','view'), (3,1,'2024-01-05 10:05','cart'), (4,1,'2024-01-05 10:15','purchase'),
 (5,1,'2024-01-05 14:00','visit'), (6,2,'2024-01-16 08:40','visit'), (7,2,'2024-01-16 08:45','view'), (8,2,'2024-01-16 08:45','view'),
 (9,2,'2024-01-16 08:55','cart'), (10,2,'2024-01-16 09:00','purchase'), (11,3,'2024-02-03 11:30','visit'), (12,3,'2024-02-03 11:40','view'),
 (13,3,'2024-02-03 12:00','purchase'), (14,4,'2024-02-05 19:00','visit'), (15,4,'2024-02-05 19:10','view'), (16,4,'2024-02-05 19:20','cart'),
 (17,5,'2024-02-15 19:50','visit'), (18,5,'2024-02-15 20:05','purchase'), (19,NULL,'2024-02-20 10:00','visit'),
 (20,1,'2024-02-10 08:00','visit'), (21,1,'2024-02-10 08:20','cart'), (22,1,'2024-02-10 08:30','purchase'),
 (23,7,'2024-03-22 14:30','visit'), (24,7,'2024-03-22 14:50','view'), (25,7,'2024-03-22 15:00','purchase'), (26,7,'2024-03-22 16:10','visit'),
 (27,9,'2024-04-02 09:30','visit'), (28,9,'2024-04-02 10:00','purchase'), (29,6,'2024-03-10 13:00','visit'), (30,6,'2024-03-10 13:30','purchase');`,
  about: {
    employees: 'Twelve staff in a four-level hierarchy. Ada is at the top. Lou reports to manager 99, who has left the company.',
    customers: 'Twelve shop customers who signed up between January and June 2024.',
    products: 'Eight products in three categories.',
    orders: 'Twenty orders, January to June 2024. Order ids 109 and 115 were deleted. There are no orders in May.',
    order_items: 'The lines of each order: product, quantity and the price actually charged.',
    events: 'Thirty website events (visit → view → cart → purchase). Event ids are not in time order.',
  },
  quirks: [
    ['NULLs', 'employees.manager_id (Ada), employees.dept (Kim), customers.email (Dana), customers.city (Finn), products.price (Lamp), orders.customer_id (guest order 122), events.customer_id (event 19)'],
    ['Ties', 'Dev and Eli both earn 120000 (Eng); Hana and Ivan both earn 90000 (Sales); Desk and Monitor both cost 300.00'],
    ['Duplicates', 'customers 5 and 9 are the same person (same email in different case, name in lower case); events 7 and 8 are the same event logged twice'],
    ['Missing rows', 'customers 8, 11 and 12 never ordered; product 8 (Lamp) was never sold; no orders at all in May; order ids 109 and 115 are missing; employee 12 reports to manager 99, who does not exist'],
    ['Dirty text', 'customer 8 has an invalid email (hugo@@mail); customer 9\'s name is in lower case'],
    ['Patterns', 'customer 3 ordered on three consecutive days (2–4 March) and again on 10 March; Gus earns more than his manager Dev; some order lines were charged a different price from the current list price (Laptop 1100.00 in January, Desk 320.00 in June)'],
  ],
};
