-- MySQL dump 10.13  Distrib 8.4.11, for Win64 (x86_64)
--
-- Host: localhost    Database: cooperative_db
-- ------------------------------------------------------
-- Server version	26.7.0

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `approval_actions`
--

DROP TABLE IF EXISTS `approval_actions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `approval_actions` (
  `approval_action_id` bigint NOT NULL AUTO_INCREMENT,
  `approval_request_id` bigint NOT NULL,
  `step_no` int NOT NULL,
  `action` enum('submitted','approved','rejected','returned','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `acted_by` bigint NOT NULL,
  `acted_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `comments` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`approval_action_id`),
  KEY `fk_approval_action_request` (`approval_request_id`),
  KEY `fk_approval_action_user` (`acted_by`),
  CONSTRAINT `fk_approval_action_request` FOREIGN KEY (`approval_request_id`) REFERENCES `approval_requests` (`approval_request_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_approval_action_user` FOREIGN KEY (`acted_by`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `approval_actions`
--

LOCK TABLES `approval_actions` WRITE;
/*!40000 ALTER TABLE `approval_actions` DISABLE KEYS */;
/*!40000 ALTER TABLE `approval_actions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `approval_requests`
--

DROP TABLE IF EXISTS `approval_requests`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `approval_requests` (
  `approval_request_id` bigint NOT NULL AUTO_INCREMENT,
  `entity_type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_id` bigint NOT NULL,
  `request_reference` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `requested_by` bigint NOT NULL,
  `requested_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `current_status` enum('pending','approved','rejected','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `current_step` int NOT NULL DEFAULT '1',
  PRIMARY KEY (`approval_request_id`),
  UNIQUE KEY `request_reference` (`request_reference`),
  KEY `fk_approval_request_user` (`requested_by`),
  KEY `idx_approval_entity` (`entity_type`,`entity_id`),
  KEY `idx_approval_status` (`current_status`),
  CONSTRAINT `fk_approval_request_user` FOREIGN KEY (`requested_by`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `approval_requests`
--

LOCK TABLES `approval_requests` WRITE;
/*!40000 ALTER TABLE `approval_requests` DISABLE KEYS */;
/*!40000 ALTER TABLE `approval_requests` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `audit_logs`
--

DROP TABLE IF EXISTS `audit_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_logs` (
  `audit_id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint DEFAULT NULL,
  `action` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_type` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_id` bigint DEFAULT NULL,
  `before_data` json DEFAULT NULL,
  `after_data` json DEFAULT NULL,
  `ip_address` varchar(45) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `user_agent` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`audit_id`),
  KEY `fk_audit_user` (`user_id`),
  KEY `idx_audit_entity` (`entity_type`,`entity_id`),
  KEY `idx_audit_created` (`created_at`),
  CONSTRAINT `fk_audit_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `audit_logs`
--

LOCK TABLES `audit_logs` WRITE;
/*!40000 ALTER TABLE `audit_logs` DISABLE KEYS */;
/*!40000 ALTER TABLE `audit_logs` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `bank_accounts`
--

DROP TABLE IF EXISTS `bank_accounts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bank_accounts` (
  `bank_account_id` int NOT NULL AUTO_INCREMENT,
  `account_name` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `bank_name` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `account_number` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `coa_account_id` int NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`bank_account_id`),
  UNIQUE KEY `account_number` (`account_number`),
  KEY `fk_bank_coa` (`coa_account_id`),
  CONSTRAINT `fk_bank_coa` FOREIGN KEY (`coa_account_id`) REFERENCES `chart_of_accounts` (`account_id`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `bank_accounts`
--

LOCK TABLES `bank_accounts` WRITE;
/*!40000 ALTER TABLE `bank_accounts` DISABLE KEYS */;
INSERT INTO `bank_accounts` VALUES (2,'M/S NIG IMMIGRATION SERVICE OSUN AL-AMMEN','STANBIC IBTC','0005728182',45,1),(3,'NIS OSUN COMMAND AL AMEEN INT FREE MPCS','ECO BANK PLC','2093073340',46,1);
/*!40000 ALTER TABLE `bank_accounts` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `branches`
--

DROP TABLE IF EXISTS `branches`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `branches` (
  `branch_id` int NOT NULL AUTO_INCREMENT,
  `branch_code` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `branch_name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `address` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phone` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`branch_id`),
  UNIQUE KEY `branch_code` (`branch_code`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `branches`
--

LOCK TABLES `branches` WRITE;
/*!40000 ALTER TABLE `branches` DISABLE KEYS */;
INSERT INTO `branches` VALUES (1,'HQ','Head Office','Nigeria',NULL,1,'2026-08-11 21:36:44');
/*!40000 ALTER TABLE `branches` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `business_installment_payments`
--

DROP TABLE IF EXISTS `business_installment_payments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `business_installment_payments` (
  `business_installment_payment_id` bigint NOT NULL AUTO_INCREMENT,
  `business_installment_id` bigint NOT NULL,
  `receipt_allocation_id` bigint NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `payment_date` date NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`business_installment_payment_id`),
  UNIQUE KEY `uq_business_receipt_allocation` (`receipt_allocation_id`),
  KEY `idx_bip_installment` (`business_installment_id`),
  KEY `idx_bip_allocation` (`receipt_allocation_id`),
  CONSTRAINT `fk_bip_installment` FOREIGN KEY (`business_installment_id`) REFERENCES `business_installments` (`business_installment_id`),
  CONSTRAINT `fk_bip_receipt_allocation` FOREIGN KEY (`receipt_allocation_id`) REFERENCES `receipt_allocations` (`allocation_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `business_installment_payments`
--

LOCK TABLES `business_installment_payments` WRITE;
/*!40000 ALTER TABLE `business_installment_payments` DISABLE KEYS */;
INSERT INTO `business_installment_payments` VALUES (1,2,19,25050.00,'2026-10-10','2026-08-16 11:13:41'),(2,3,28,55000.00,'2026-10-10','2026-08-16 11:13:41'),(3,4,29,15000.00,'2026-10-10','2026-08-16 11:13:41'),(4,1,15,24950.00,'2026-10-01','2026-08-16 12:04:56'),(5,1,17,30050.00,'2026-10-05','2026-08-16 12:04:56'),(6,2,18,29950.00,'2026-10-05','2026-08-16 12:04:56'),(7,4,30,40000.00,'2026-10-15','2026-08-16 12:04:56'),(8,5,31,30000.00,'2026-10-15','2026-08-16 12:04:56'),(9,5,57,25000.00,'2026-08-16','2026-08-16 21:27:16');
/*!40000 ALTER TABLE `business_installment_payments` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `business_installments`
--

DROP TABLE IF EXISTS `business_installments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `business_installments` (
  `business_installment_id` bigint NOT NULL AUTO_INCREMENT,
  `business_id` bigint NOT NULL,
  `installment_no` int NOT NULL,
  `due_date` date NOT NULL,
  `amount_due` decimal(18,2) NOT NULL,
  `amount_paid` decimal(18,2) NOT NULL DEFAULT '0.00',
  `status` enum('pending','partially_paid','paid','overdue','waived') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `paid_date` date DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`business_installment_id`),
  UNIQUE KEY `uq_business_installment` (`business_id`,`installment_no`),
  KEY `idx_business_installment_due` (`due_date`,`status`),
  CONSTRAINT `fk_business_installment_business` FOREIGN KEY (`business_id`) REFERENCES `business_transactions` (`business_id`) ON DELETE CASCADE,
  CONSTRAINT `chk_business_installment_due` CHECK ((`amount_due` > 0))
) ENGINE=InnoDB AUTO_INCREMENT=21 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `business_installments`
--

LOCK TABLES `business_installments` WRITE;
/*!40000 ALTER TABLE `business_installments` DISABLE KEYS */;
INSERT INTO `business_installments` VALUES (1,1,1,'2026-09-01',55000.00,55000.00,'paid','2026-10-05','2026-08-12 12:37:08'),(2,1,2,'2026-10-01',55000.00,55000.00,'paid','2026-10-10','2026-08-12 12:37:09'),(3,1,3,'2026-11-01',55000.00,55000.00,'paid','2026-10-10','2026-08-12 12:37:09'),(4,1,4,'2026-12-01',55000.00,55000.00,'paid','2026-10-15','2026-08-12 12:37:09'),(5,1,5,'2027-01-01',55000.00,55000.00,'paid','2026-08-16','2026-08-12 12:37:09'),(6,1,6,'2027-02-01',55000.00,0.00,'pending',NULL,'2026-08-12 12:37:09'),(7,1,7,'2027-03-01',55000.00,0.00,'pending',NULL,'2026-08-12 12:37:09'),(8,1,8,'2027-04-01',55000.00,0.00,'pending',NULL,'2026-08-12 12:37:09'),(9,1,9,'2027-05-01',55000.00,0.00,'pending',NULL,'2026-08-12 12:37:09'),(10,1,10,'2027-06-01',55000.00,0.00,'pending',NULL,'2026-08-12 12:37:09'),(11,2,1,'2026-09-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:39'),(12,2,2,'2026-10-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:40'),(13,2,3,'2026-11-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:40'),(14,2,4,'2026-12-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:40'),(15,2,5,'2027-01-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:40'),(16,2,6,'2027-02-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:40'),(17,2,7,'2027-03-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:41'),(18,2,8,'2027-04-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:41'),(19,2,9,'2027-05-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:41'),(20,2,10,'2027-06-20',22000.00,0.00,'pending',NULL,'2026-08-20 13:51:41');
/*!40000 ALTER TABLE `business_installments` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `business_transactions`
--

DROP TABLE IF EXISTS `business_transactions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `business_transactions` (
  `business_id` bigint NOT NULL AUTO_INCREMENT,
  `business_no` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `business_type` enum('internal','external') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `member_id` bigint DEFAULT NULL,
  `external_customer_id` bigint DEFAULT NULL,
  `item_description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `cost_price` decimal(18,2) NOT NULL,
  `profit_percent` decimal(5,2) NOT NULL DEFAULT '10.00',
  `profit_amount` decimal(18,2) NOT NULL,
  `selling_price` decimal(18,2) NOT NULL,
  `tenure_months` int NOT NULL,
  `installment_amount` decimal(18,2) NOT NULL,
  `transaction_date` date NOT NULL,
  `first_due_date` date NOT NULL,
  `maturity_date` date NOT NULL,
  `total_paid` decimal(18,2) NOT NULL DEFAULT '0.00',
  `status` enum('pending','approved','active','fully_paid','defaulted','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `created_by` bigint NOT NULL,
  `approved_by` bigint DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`business_id`),
  UNIQUE KEY `business_no` (`business_no`),
  KEY `fk_business_created_by` (`created_by`),
  KEY `fk_business_approved_by` (`approved_by`),
  KEY `idx_business_member` (`member_id`),
  KEY `idx_business_customer` (`external_customer_id`),
  KEY `idx_business_status` (`status`),
  KEY `idx_business_date` (`transaction_date`),
  CONSTRAINT `fk_business_approved_by` FOREIGN KEY (`approved_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `fk_business_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `fk_business_external_customer` FOREIGN KEY (`external_customer_id`) REFERENCES `external_customers` (`external_customer_id`),
  CONSTRAINT `fk_business_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `chk_business_cost` CHECK ((`cost_price` > 0)),
  CONSTRAINT `chk_business_party` CHECK ((((`business_type` = _cp850'internal') and (`member_id` is not null) and (`external_customer_id` is null)) or ((`business_type` = _cp850'external') and (`external_customer_id` is not null) and (`member_id` is null)))),
  CONSTRAINT `chk_business_price` CHECK ((`selling_price` >= `cost_price`)),
  CONSTRAINT `chk_business_profit` CHECK ((`profit_percent` >= 0)),
  CONSTRAINT `chk_business_tenure` CHECK ((`tenure_months` between 1 and 10))
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `business_transactions`
--

LOCK TABLES `business_transactions` WRITE;
/*!40000 ALTER TABLE `business_transactions` DISABLE KEYS */;
INSERT INTO `business_transactions` VALUES (1,'INT-1786538228659-3','internal',3,NULL,'Laptop Computer',500000.00,10.00,50000.00,550000.00,10,55000.00,'2026-08-12','2026-09-01','2027-06-01',110000.00,'active',1,1,'2026-08-13 16:12:24','2026-08-12 12:37:08','2026-08-15 14:08:36'),(2,'INT-1787233895859-1','internal',1,NULL,'20 bags of cement at 10000',200000.00,10.00,20000.00,220000.00,10,22000.00,'2026-08-20','2026-09-20','2027-06-20',0.00,'active',1,1,'2026-08-20 15:17:51','2026-08-20 13:51:35','2026-08-20 14:20:49');
/*!40000 ALTER TABLE `business_transactions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `chart_of_accounts`
--

DROP TABLE IF EXISTS `chart_of_accounts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `chart_of_accounts` (
  `account_id` int NOT NULL AUTO_INCREMENT,
  `parent_account_id` int DEFAULT NULL,
  `account_code` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `account_name` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `account_type` enum('asset','liability','equity','income','expense') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `normal_balance` enum('debit','credit') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `allow_posting` tinyint(1) NOT NULL DEFAULT '1',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`account_id`),
  UNIQUE KEY `account_code` (`account_code`),
  KEY `fk_coa_parent` (`parent_account_id`),
  CONSTRAINT `fk_coa_parent` FOREIGN KEY (`parent_account_id`) REFERENCES `chart_of_accounts` (`account_id`)
) ENGINE=InnoDB AUTO_INCREMENT=52 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `chart_of_accounts`
--

LOCK TABLES `chart_of_accounts` WRITE;
/*!40000 ALTER TABLE `chart_of_accounts` DISABLE KEYS */;
INSERT INTO `chart_of_accounts` VALUES (1,NULL,'1010','Cash on Hand','asset','debit',1,1),(2,NULL,'1020','Bank Account','asset','debit',1,1),(3,NULL,'1100','Member Interest-Free Loan Receivable','asset','debit',1,1),(4,NULL,'2010','Member Ordinary Savings','liability','debit',1,1),(5,NULL,'2020','Member Target Savings','liability','debit',1,1),(6,NULL,'3010','Member Share Capital','equity','debit',1,1),(7,NULL,'4010','Internal Business Profit','income','debit',1,1),(8,NULL,'4020','External Business Profit','income','debit',1,1),(9,NULL,'5010','General Operating Expenses','expense','debit',1,1),(31,NULL,'1110','Internal Business Receivable','asset','debit',1,1),(32,NULL,'1120','External Business Receivable','asset','debit',1,1),(33,NULL,'1200','Business Assets','asset','debit',1,1),(34,NULL,'1210','Motor Vehicles and Buses','asset','debit',1,1),(35,NULL,'3020','Retained Surplus','equity','debit',1,1),(36,NULL,'4030','Bus Hire Income','income','debit',1,1),(37,NULL,'4040','Other Business Income','income','debit',1,1),(38,NULL,'4050','Administrative Fee Income','income','debit',1,1),(39,NULL,'5020','Vehicle Running Expenses','expense','debit',1,1),(40,NULL,'5030','Vehicle Repairs and Maintenance','expense','debit',1,1),(41,NULL,'5040','Business Operating Expenses','expense','debit',1,1),(42,NULL,'5050','Administrative Expenses','expense','debit',1,1),(43,NULL,'4060','Development Levy Income','income','debit',1,1),(44,NULL,'4070','Feasibility Levy Income','income','debit',1,1),(45,NULL,'1021','Cooperative Bank Account - STANBIC IBTC','asset','debit',1,1),(46,NULL,'1022','Cooperative Bank Account - ECO BANK PLC','asset','debit',1,1),(47,NULL,'1130','Member Development Levy Receivable','asset','debit',1,1),(48,NULL,'4080','Registration Fee Income','income','debit',1,1),(49,NULL,'4090','Bylaw Fee Income','income','debit',1,1),(50,NULL,'4100','Passbook Fee Income','income','debit',1,1),(51,9,'5060','Historical CBN and Bank Transfer Charges','expense','debit',1,1);
/*!40000 ALTER TABLE `chart_of_accounts` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `cooperative_period_status_history`
--

DROP TABLE IF EXISTS `cooperative_period_status_history`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `cooperative_period_status_history` (
  `history_id` bigint NOT NULL AUTO_INCREMENT,
  `period_id` int NOT NULL,
  `old_status` enum('open','closed') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `new_status` enum('open','closed') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `reason` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `changed_by` bigint NOT NULL,
  `changed_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`history_id`),
  KEY `idx_period_history_period` (`period_id`),
  KEY `idx_period_history_changed_by` (`changed_by`),
  CONSTRAINT `fk_period_history_period` FOREIGN KEY (`period_id`) REFERENCES `cooperative_periods` (`period_id`),
  CONSTRAINT `fk_period_history_user` FOREIGN KEY (`changed_by`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `cooperative_period_status_history`
--

LOCK TABLES `cooperative_period_status_history` WRITE;
/*!40000 ALTER TABLE `cooperative_period_status_history` DISABLE KEYS */;
INSERT INTO `cooperative_period_status_history` VALUES (1,3,'closed','open','Testing authorized reopening of the September 2026 cooperative period.',1,'2026-08-16 12:52:07'),(2,3,'open','closed','September 2026 cooperative period we auditing.',1,'2026-08-16 12:54:00'),(3,3,'closed','open','Reopening September 2026 period to enter authorized transactions.',1,'2026-08-16 21:15:51');
/*!40000 ALTER TABLE `cooperative_period_status_history` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `cooperative_periods`
--

DROP TABLE IF EXISTS `cooperative_periods`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `cooperative_periods` (
  `period_id` int NOT NULL AUTO_INCREMENT,
  `period_year` smallint NOT NULL,
  `period_month` tinyint NOT NULL,
  `period_name` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `status` enum('open','closed') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'open',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`period_id`),
  UNIQUE KEY `uq_cooperative_period` (`period_year`,`period_month`),
  UNIQUE KEY `uq_cooperative_period_dates` (`start_date`,`end_date`),
  CONSTRAINT `chk_cooperative_period_dates` CHECK ((`end_date` >= `start_date`)),
  CONSTRAINT `chk_cooperative_period_month` CHECK ((`period_month` between 1 and 12))
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `cooperative_periods`
--

LOCK TABLES `cooperative_periods` WRITE;
/*!40000 ALTER TABLE `cooperative_periods` DISABLE KEYS */;
INSERT INTO `cooperative_periods` VALUES (1,2026,7,'July 2026','2026-07-21','2026-08-20','open','2026-08-15 13:11:15'),(2,2026,8,'August 2026','2026-08-21','2026-09-20','open','2026-08-15 13:11:15'),(3,2026,9,'September 2026','2026-09-21','2026-10-20','open','2026-08-15 13:11:15');
/*!40000 ALTER TABLE `cooperative_periods` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `disbursements`
--

DROP TABLE IF EXISTS `disbursements`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `disbursements` (
  `disbursement_id` bigint NOT NULL AUTO_INCREMENT,
  `disbursement_no` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `financing_id` bigint DEFAULT NULL,
  `member_id` bigint DEFAULT NULL,
  `disbursement_date` datetime NOT NULL,
  `payment_method_id` int NOT NULL,
  `bank_account_id` int DEFAULT NULL,
  `amount` decimal(18,2) NOT NULL,
  `purpose` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('pending','approved','paid','posted','reversed','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `journal_id` bigint DEFAULT NULL,
  `created_by` bigint NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`disbursement_id`),
  UNIQUE KEY `disbursement_no` (`disbursement_no`),
  KEY `fk_disb_financing` (`financing_id`),
  KEY `fk_disb_member` (`member_id`),
  KEY `fk_disb_method` (`payment_method_id`),
  KEY `fk_disb_bank` (`bank_account_id`),
  KEY `fk_disb_journal` (`journal_id`),
  KEY `fk_disb_created_by` (`created_by`),
  CONSTRAINT `fk_disb_bank` FOREIGN KEY (`bank_account_id`) REFERENCES `bank_accounts` (`bank_account_id`),
  CONSTRAINT `fk_disb_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `fk_disb_financing` FOREIGN KEY (`financing_id`) REFERENCES `financing_accounts` (`financing_id`),
  CONSTRAINT `fk_disb_journal` FOREIGN KEY (`journal_id`) REFERENCES `journal_entries` (`journal_id`),
  CONSTRAINT `fk_disb_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `fk_disb_method` FOREIGN KEY (`payment_method_id`) REFERENCES `payment_methods` (`payment_method_id`),
  CONSTRAINT `chk_disbursement_amount` CHECK ((`amount` > 0))
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `disbursements`
--

LOCK TABLES `disbursements` WRITE;
/*!40000 ALTER TABLE `disbursements` DISABLE KEYS */;
INSERT INTO `disbursements` VALUES (1,'DISB-1786535518928-1',1,3,'2026-08-12 00:00:00',1,NULL,300000.00,'Interest-free member loan disbursement','posted',1,1,'2026-08-12 11:51:59'),(2,'DISB-1787232970852-2',2,2,'2026-08-20 00:00:00',9,2,2000000.00,'Interest-free member loan disbursement','posted',28,1,'2026-08-20 13:36:12');
/*!40000 ALTER TABLE `disbursements` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `distribution_runs`
--

DROP TABLE IF EXISTS `distribution_runs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `distribution_runs` (
  `distribution_run_id` bigint NOT NULL AUTO_INCREMENT,
  `fiscal_period_id` int NOT NULL,
  `distribution_type` enum('dividend','patronage_refund','profit_share','bonus') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `run_reference` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `declaration_date` date NOT NULL,
  `total_amount` decimal(18,2) NOT NULL,
  `basis` enum('share_balance','savings_balance','patronage','manual') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `rate_percent` decimal(9,4) DEFAULT NULL,
  `status` enum('draft','approved','posted','paid','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'draft',
  `journal_id` bigint DEFAULT NULL,
  PRIMARY KEY (`distribution_run_id`),
  UNIQUE KEY `run_reference` (`run_reference`),
  KEY `fk_distribution_period` (`fiscal_period_id`),
  KEY `fk_distribution_journal` (`journal_id`),
  CONSTRAINT `fk_distribution_journal` FOREIGN KEY (`journal_id`) REFERENCES `journal_entries` (`journal_id`),
  CONSTRAINT `fk_distribution_period` FOREIGN KEY (`fiscal_period_id`) REFERENCES `fiscal_periods` (`fiscal_period_id`),
  CONSTRAINT `chk_distribution_total` CHECK ((`total_amount` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `distribution_runs`
--

LOCK TABLES `distribution_runs` WRITE;
/*!40000 ALTER TABLE `distribution_runs` DISABLE KEYS */;
/*!40000 ALTER TABLE `distribution_runs` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `documents`
--

DROP TABLE IF EXISTS `documents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `documents` (
  `document_id` bigint NOT NULL AUTO_INCREMENT,
  `entity_type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_id` bigint NOT NULL,
  `document_type` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `file_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `storage_key` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `mime_type` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `file_size_bytes` bigint DEFAULT NULL,
  `uploaded_by` bigint NOT NULL,
  `uploaded_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`document_id`),
  KEY `fk_document_user` (`uploaded_by`),
  KEY `idx_document_entity` (`entity_type`,`entity_id`),
  CONSTRAINT `fk_document_user` FOREIGN KEY (`uploaded_by`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `documents`
--

LOCK TABLES `documents` WRITE;
/*!40000 ALTER TABLE `documents` DISABLE KEYS */;
/*!40000 ALTER TABLE `documents` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `external_customers`
--

DROP TABLE IF EXISTS `external_customers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `external_customers` (
  `external_customer_id` bigint NOT NULL AUTO_INCREMENT,
  `customer_no` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `full_name` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone` varchar(25) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `address` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `occupation` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `identification_type` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `identification_no` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contact_person_name` varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contact_person_phone` varchar(25) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contact_person_email` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `referee_member_id` bigint DEFAULT NULL,
  `status` enum('active','suspended','inactive') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`external_customer_id`),
  UNIQUE KEY `customer_no` (`customer_no`),
  KEY `idx_external_customer_phone` (`phone`),
  KEY `idx_external_customer_name` (`full_name`),
  KEY `idx_external_customer_referee` (`referee_member_id`),
  CONSTRAINT `fk_external_customer_referee` FOREIGN KEY (`referee_member_id`) REFERENCES `members` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `external_customers`
--

LOCK TABLES `external_customers` WRITE;
/*!40000 ALTER TABLE `external_customers` DISABLE KEYS */;
/*!40000 ALTER TABLE `external_customers` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `financing_accounts`
--

DROP TABLE IF EXISTS `financing_accounts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `financing_accounts` (
  `financing_id` bigint NOT NULL AUTO_INCREMENT,
  `application_id` bigint NOT NULL,
  `financing_no` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `member_id` bigint NOT NULL,
  `product_id` int NOT NULL,
  `principal_amount` decimal(18,2) NOT NULL,
  `markup_profit` decimal(18,2) NOT NULL DEFAULT '0.00',
  `admin_fee` decimal(18,2) NOT NULL DEFAULT '0.00',
  `total_repayable` decimal(18,2) NOT NULL,
  `tenure_months` int NOT NULL,
  `installment_frequency` enum('monthly','weekly','fortnightly','custom') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'monthly',
  `installment_amount` decimal(18,2) NOT NULL,
  `disbursement_date` date DEFAULT NULL,
  `first_due_date` date DEFAULT NULL,
  `maturity_date` date DEFAULT NULL,
  `status` enum('approved','active','fully_paid','restructured','defaulted','written_off','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'approved',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`financing_id`),
  UNIQUE KEY `application_id` (`application_id`),
  UNIQUE KEY `financing_no` (`financing_no`),
  KEY `fk_fin_account_product` (`product_id`),
  KEY `idx_fin_account_member_status` (`member_id`,`status`),
  CONSTRAINT `fk_fin_account_application` FOREIGN KEY (`application_id`) REFERENCES `financing_applications` (`application_id`),
  CONSTRAINT `fk_fin_account_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `fk_fin_account_product` FOREIGN KEY (`product_id`) REFERENCES `financing_products` (`product_id`),
  CONSTRAINT `chk_fin_markup` CHECK ((`markup_profit` >= 0)),
  CONSTRAINT `chk_fin_principal` CHECK ((`principal_amount` > 0)),
  CONSTRAINT `chk_fin_total` CHECK ((`total_repayable` >= `principal_amount`))
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `financing_accounts`
--

LOCK TABLES `financing_accounts` WRITE;
/*!40000 ALTER TABLE `financing_accounts` DISABLE KEYS */;
INSERT INTO `financing_accounts` VALUES (1,1,'IFL-1786534185320',3,1,300000.00,0.00,0.00,300000.00,12,'monthly',25000.00,'2026-08-12','2026-09-01','2027-08-01','active','2026-08-12 11:29:45'),(2,2,'IFL-1787232687277',2,1,2000000.00,0.00,0.00,2000000.00,18,'monthly',111111.11,'2026-08-20','2026-09-01','2028-02-01','active','2026-08-20 13:31:28');
/*!40000 ALTER TABLE `financing_accounts` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `financing_applications`
--

DROP TABLE IF EXISTS `financing_applications`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `financing_applications` (
  `application_id` bigint NOT NULL AUTO_INCREMENT,
  `member_id` bigint NOT NULL,
  `product_id` int NOT NULL,
  `application_no` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `requested_amount` decimal(18,2) NOT NULL,
  `requested_tenure_months` int NOT NULL,
  `purpose` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `application_date` date NOT NULL,
  `status` enum('draft','submitted','under_review','approved','rejected','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'draft',
  `approved_amount` decimal(18,2) DEFAULT NULL,
  `approved_tenure_months` int DEFAULT NULL,
  `decision_date` date DEFAULT NULL,
  PRIMARY KEY (`application_id`),
  UNIQUE KEY `application_no` (`application_no`),
  KEY `fk_fin_app_product` (`product_id`),
  KEY `idx_fin_app_member_status` (`member_id`,`status`),
  CONSTRAINT `fk_fin_app_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `fk_fin_app_product` FOREIGN KEY (`product_id`) REFERENCES `financing_products` (`product_id`),
  CONSTRAINT `chk_fin_app_amount` CHECK ((`requested_amount` > 0))
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `financing_applications`
--

LOCK TABLES `financing_applications` WRITE;
/*!40000 ALTER TABLE `financing_applications` DISABLE KEYS */;
INSERT INTO `financing_applications` VALUES (1,3,1,'LNAPP-1786533424415',300000.00,12,'Personal welfare support','2026-08-12','approved',300000.00,12,'2026-08-12'),(2,2,1,'LOAN-1787067315846-2',2000000.00,18,'personal','2026-08-18','approved',2000000.00,18,'2026-08-20');
/*!40000 ALTER TABLE `financing_applications` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `financing_guarantors`
--

DROP TABLE IF EXISTS `financing_guarantors`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `financing_guarantors` (
  `guarantor_id` bigint NOT NULL AUTO_INCREMENT,
  `financing_id` bigint NOT NULL,
  `guarantor_member_id` bigint DEFAULT NULL,
  `guarantor_name` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `phone` varchar(25) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `guarantee_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `status` enum('pending','accepted','released','called') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  PRIMARY KEY (`guarantor_id`),
  KEY `fk_guarantor_financing` (`financing_id`),
  KEY `fk_guarantor_member` (`guarantor_member_id`),
  CONSTRAINT `fk_guarantor_financing` FOREIGN KEY (`financing_id`) REFERENCES `financing_accounts` (`financing_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_guarantor_member` FOREIGN KEY (`guarantor_member_id`) REFERENCES `members` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `financing_guarantors`
--

LOCK TABLES `financing_guarantors` WRITE;
/*!40000 ALTER TABLE `financing_guarantors` DISABLE KEYS */;
/*!40000 ALTER TABLE `financing_guarantors` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `financing_installments`
--

DROP TABLE IF EXISTS `financing_installments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `financing_installments` (
  `installment_id` bigint NOT NULL AUTO_INCREMENT,
  `financing_id` bigint NOT NULL,
  `installment_no` int NOT NULL,
  `due_date` date NOT NULL,
  `principal_due` decimal(18,2) NOT NULL DEFAULT '0.00',
  `profit_due` decimal(18,2) NOT NULL DEFAULT '0.00',
  `fee_due` decimal(18,2) NOT NULL DEFAULT '0.00',
  `total_due` decimal(18,2) GENERATED ALWAYS AS (((`principal_due` + `profit_due`) + `fee_due`)) STORED,
  `amount_paid` decimal(18,2) NOT NULL DEFAULT '0.00',
  `status` enum('pending','partially_paid','paid','overdue','waived') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `paid_date` date DEFAULT NULL,
  PRIMARY KEY (`installment_id`),
  UNIQUE KEY `uq_fin_installment` (`financing_id`,`installment_no`),
  KEY `idx_installment_due` (`due_date`,`status`),
  CONSTRAINT `fk_installment_financing` FOREIGN KEY (`financing_id`) REFERENCES `financing_accounts` (`financing_id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=31 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `financing_installments`
--

LOCK TABLES `financing_installments` WRITE;
/*!40000 ALTER TABLE `financing_installments` DISABLE KEYS */;
INSERT INTO `financing_installments` (`installment_id`, `financing_id`, `installment_no`, `due_date`, `principal_due`, `profit_due`, `fee_due`, `amount_paid`, `status`, `paid_date`) VALUES (1,1,1,'2026-09-01',25000.00,0.00,0.00,25000.00,'paid','2026-09-01'),(2,1,2,'2026-10-01',25000.00,0.00,0.00,25000.00,'paid','2026-10-01'),(3,1,3,'2026-11-01',25000.00,0.00,0.00,25000.00,'paid','2026-10-10'),(4,1,4,'2026-12-01',25000.00,0.00,0.00,25000.00,'paid','2026-08-16'),(5,1,5,'2027-01-01',25000.00,0.00,0.00,5000.00,'partially_paid',NULL),(6,1,6,'2027-02-01',25000.00,0.00,0.00,0.00,'pending',NULL),(7,1,7,'2027-03-01',25000.00,0.00,0.00,0.00,'pending',NULL),(8,1,8,'2027-04-01',25000.00,0.00,0.00,0.00,'pending',NULL),(9,1,9,'2027-05-01',25000.00,0.00,0.00,0.00,'pending',NULL),(10,1,10,'2027-06-01',25000.00,0.00,0.00,0.00,'pending',NULL),(11,1,11,'2027-07-01',25000.00,0.00,0.00,0.00,'pending',NULL),(12,1,12,'2027-08-01',25000.00,0.00,0.00,0.00,'pending',NULL),(13,2,1,'2026-09-01',111111.11,0.00,0.00,0.00,'pending',NULL),(14,2,2,'2026-10-01',111111.11,0.00,0.00,0.00,'pending',NULL),(15,2,3,'2026-11-01',111111.11,0.00,0.00,0.00,'pending',NULL),(16,2,4,'2026-12-01',111111.11,0.00,0.00,0.00,'pending',NULL),(17,2,5,'2027-01-01',111111.11,0.00,0.00,0.00,'pending',NULL),(18,2,6,'2027-02-01',111111.11,0.00,0.00,0.00,'pending',NULL),(19,2,7,'2027-03-01',111111.11,0.00,0.00,0.00,'pending',NULL),(20,2,8,'2027-04-01',111111.11,0.00,0.00,0.00,'pending',NULL),(21,2,9,'2027-05-01',111111.11,0.00,0.00,0.00,'pending',NULL),(22,2,10,'2027-06-01',111111.11,0.00,0.00,0.00,'pending',NULL),(23,2,11,'2027-07-01',111111.11,0.00,0.00,0.00,'pending',NULL),(24,2,12,'2027-08-01',111111.11,0.00,0.00,0.00,'pending',NULL),(25,2,13,'2027-09-01',111111.11,0.00,0.00,0.00,'pending',NULL),(26,2,14,'2027-10-01',111111.11,0.00,0.00,0.00,'pending',NULL),(27,2,15,'2027-11-01',111111.11,0.00,0.00,0.00,'pending',NULL),(28,2,16,'2027-12-01',111111.11,0.00,0.00,0.00,'pending',NULL),(29,2,17,'2028-01-01',111111.11,0.00,0.00,0.00,'pending',NULL),(30,2,18,'2028-02-01',111111.13,0.00,0.00,0.00,'pending',NULL);
/*!40000 ALTER TABLE `financing_installments` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `financing_products`
--

DROP TABLE IF EXISTS `financing_products`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `financing_products` (
  `product_id` int NOT NULL AUTO_INCREMENT,
  `product_code` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `product_name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `product_type` enum('qard_hasan','murabaha_cost_plus','musharakah') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `min_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `max_amount` decimal(18,2) DEFAULT NULL,
  `min_tenure_months` int NOT NULL DEFAULT '1',
  `max_tenure_months` int NOT NULL,
  `default_admin_fee` decimal(18,2) NOT NULL DEFAULT '0.00',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`product_id`),
  UNIQUE KEY `product_code` (`product_code`),
  CONSTRAINT `chk_fin_product_amounts` CHECK (((`max_amount` is null) or (`max_amount` >= `min_amount`))),
  CONSTRAINT `chk_fin_product_tenure` CHECK ((`max_tenure_months` >= `min_tenure_months`))
) ENGINE=InnoDB AUTO_INCREMENT=5 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `financing_products`
--

LOCK TABLES `financing_products` WRITE;
/*!40000 ALTER TABLE `financing_products` DISABLE KEYS */;
INSERT INTO `financing_products` VALUES (1,'QH-001','Interest-Free Member Loan','qard_hasan',10000.00,1000000.00,1,18,0.00,1),(2,'MUR-001','Murabaha Cost Plus Financing','murabaha_cost_plus',50000.00,5000000.00,1,36,0.00,0),(3,'MUS-001','Musharakah Partnership Financing','musharakah',100000.00,10000000.00,3,60,0.00,0),(4,'CL-001','Compassion Loan','qard_hasan',1000.00,100000.00,1,5,0.00,1);
/*!40000 ALTER TABLE `financing_products` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `financing_security`
--

DROP TABLE IF EXISTS `financing_security`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `financing_security` (
  `security_id` bigint NOT NULL AUTO_INCREMENT,
  `financing_id` bigint NOT NULL,
  `security_type` enum('savings_lien','shares_lien','asset','guarantee','other') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `estimated_value` decimal(18,2) DEFAULT NULL,
  `document_reference` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('active','released','enforced') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  PRIMARY KEY (`security_id`),
  KEY `fk_security_financing` (`financing_id`),
  CONSTRAINT `fk_security_financing` FOREIGN KEY (`financing_id`) REFERENCES `financing_accounts` (`financing_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `financing_security`
--

LOCK TABLES `financing_security` WRITE;
/*!40000 ALTER TABLE `financing_security` DISABLE KEYS */;
/*!40000 ALTER TABLE `financing_security` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `fiscal_periods`
--

DROP TABLE IF EXISTS `fiscal_periods`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `fiscal_periods` (
  `fiscal_period_id` int NOT NULL AUTO_INCREMENT,
  `period_name` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `status` enum('open','closed','locked') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'open',
  PRIMARY KEY (`fiscal_period_id`),
  UNIQUE KEY `uq_fiscal_dates` (`start_date`,`end_date`),
  CONSTRAINT `chk_fiscal_dates` CHECK ((`end_date` >= `start_date`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `fiscal_periods`
--

LOCK TABLES `fiscal_periods` WRITE;
/*!40000 ALTER TABLE `fiscal_periods` DISABLE KEYS */;
/*!40000 ALTER TABLE `fiscal_periods` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `installment_payments`
--

DROP TABLE IF EXISTS `installment_payments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `installment_payments` (
  `installment_payment_id` bigint NOT NULL AUTO_INCREMENT,
  `installment_id` bigint NOT NULL,
  `receipt_allocation_id` bigint NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `payment_date` date NOT NULL,
  PRIMARY KEY (`installment_payment_id`),
  KEY `fk_inst_payment_installment` (`installment_id`),
  KEY `fk_inst_payment_allocation` (`receipt_allocation_id`),
  CONSTRAINT `fk_inst_payment_allocation` FOREIGN KEY (`receipt_allocation_id`) REFERENCES `receipt_allocations` (`allocation_id`),
  CONSTRAINT `fk_inst_payment_installment` FOREIGN KEY (`installment_id`) REFERENCES `financing_installments` (`installment_id`),
  CONSTRAINT `chk_installment_payment_amount` CHECK ((`amount` > 0))
) ENGINE=InnoDB AUTO_INCREMENT=7 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `installment_payments`
--

LOCK TABLES `installment_payments` WRITE;
/*!40000 ALTER TABLE `installment_payments` DISABLE KEYS */;
INSERT INTO `installment_payments` VALUES (1,1,1,25000.00,'2026-09-01'),(2,2,14,25000.00,'2026-10-01'),(3,3,24,25000.00,'2026-10-10'),(4,4,25,15000.00,'2026-10-10'),(5,4,55,10000.00,'2026-08-16'),(6,5,56,5000.00,'2026-08-16');
/*!40000 ALTER TABLE `installment_payments` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `journal_entries`
--

DROP TABLE IF EXISTS `journal_entries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `journal_entries` (
  `journal_id` bigint NOT NULL AUTO_INCREMENT,
  `fiscal_period_id` int DEFAULT NULL,
  `entry_date` date NOT NULL,
  `reference_no` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_type` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_id` bigint DEFAULT NULL,
  `description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('draft','approved','posted','reversed') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'draft',
  `created_by` bigint NOT NULL,
  `approved_by` bigint DEFAULT NULL,
  `posted_by` bigint DEFAULT NULL,
  `posted_at` datetime DEFAULT NULL,
  `reversal_of_journal_id` bigint DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`journal_id`),
  UNIQUE KEY `reference_no` (`reference_no`),
  KEY `fk_journal_period` (`fiscal_period_id`),
  KEY `fk_journal_reversal` (`reversal_of_journal_id`),
  KEY `idx_journal_date_status` (`entry_date`,`status`),
  KEY `fk_journal_created_by` (`created_by`),
  KEY `fk_journal_approved_by` (`approved_by`),
  KEY `fk_journal_posted_by` (`posted_by`),
  CONSTRAINT `fk_journal_approved_by` FOREIGN KEY (`approved_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `fk_journal_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `fk_journal_period` FOREIGN KEY (`fiscal_period_id`) REFERENCES `fiscal_periods` (`fiscal_period_id`),
  CONSTRAINT `fk_journal_posted_by` FOREIGN KEY (`posted_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `fk_journal_reversal` FOREIGN KEY (`reversal_of_journal_id`) REFERENCES `journal_entries` (`journal_id`)
) ENGINE=InnoDB AUTO_INCREMENT=30 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `journal_entries`
--

LOCK TABLES `journal_entries` WRITE;
/*!40000 ALTER TABLE `journal_entries` DISABLE KEYS */;
INSERT INTO `journal_entries` VALUES (1,NULL,'2026-08-12','JNL-1786535518928-1','loan_disbursement',1,'Interest-free loan disbursement IFL-1786534185320','posted',1,NULL,1,'2026-08-12 12:52:00',NULL,'2026-08-12 11:51:58'),(2,NULL,'2026-09-01','JNL-RPY-1786536096057-1','loan_repayment',1,'Interest-free loan repayment IFL-1786534185320','posted',1,NULL,1,'2026-08-12 13:01:36',NULL,'2026-08-12 12:01:36'),(3,NULL,'2026-08-13','INT-ACT-1786643849127-1','internal_business_activation',1,'Internal business activation INT-1786538228659-3','posted',1,NULL,1,'2026-08-13 18:57:31',NULL,'2026-08-13 17:57:29'),(4,NULL,'2026-08-13','JNL-RCP-1786653565733-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-13 21:39:29',NULL,'2026-08-13 20:39:25'),(5,NULL,'2026-08-13','JNL-RCP-1786654449284-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-13 21:54:09',NULL,'2026-08-13 20:54:09'),(6,NULL,'2026-08-13','JNL-RCP-1786654867399-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-13 22:01:07',NULL,'2026-08-13 21:01:07'),(7,NULL,'2026-10-01','JNL-RCP-1786655219226-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-13 22:06:59',NULL,'2026-08-13 21:06:59'),(8,NULL,'2026-10-05','JNL-RCP-1786800642093-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-15 14:30:43',NULL,'2026-08-15 13:30:42'),(9,NULL,'2026-10-10','JNL-RCP-1786802916338-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-15 15:08:37',NULL,'2026-08-15 14:08:36'),(10,NULL,'2026-10-10','JNL-RCP-1786803588620-3','member_payment',NULL,'Member payment COOP-0003','reversed',1,NULL,1,'2026-08-15 15:19:49',NULL,'2026-08-15 14:19:48'),(11,NULL,'2026-10-10','JNL-RCP-1786808638194-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-15 16:44:01',NULL,'2026-08-15 15:43:58'),(12,NULL,'2026-10-10','JNL-RCP-1786808727939-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-15 16:45:28',NULL,'2026-08-15 15:45:27'),(13,NULL,'2026-10-15','JNL-RCP-1786810792078-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-15 17:19:53',NULL,'2026-08-15 16:19:52'),(14,NULL,'2026-08-16','REV-RCP-1786803588620-3-1786879538929','receipt_reversal',8,'Reversal of receipt RCP-1786803588620-3: Duplicate test transaction','posted',1,NULL,1,'2026-08-16 12:25:40',10,'2026-08-16 11:25:38'),(15,NULL,'2026-09-21','DEVLEVY-2026-09-1786882500001','development_levy_accrual',3,'Development Levy accrual for September 2026','posted',1,NULL,1,'2026-08-16 13:15:00',NULL,'2026-08-16 12:15:00'),(16,NULL,'2026-10-18','JNL-RCP-1786883006694-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-16 13:23:27',NULL,'2026-08-16 12:23:26'),(21,NULL,'2026-08-16','JNL-RCP-1786915632214-3','member_payment',NULL,'Member payment COOP-0003','posted',1,NULL,1,'2026-08-16 22:27:18',NULL,'2026-08-16 21:27:12'),(23,NULL,'2026-08-16','JNL-RCP-1786916227417-2','member_payment',NULL,'Member payment COOP-0001','posted',1,NULL,1,'2026-08-16 22:37:11',NULL,'2026-08-16 21:37:07'),(24,NULL,'2026-08-16','JNL-RCP-1786916347726-1','member_payment',NULL,'Member payment COOP-0045','posted',1,NULL,1,'2026-08-16 22:39:07',NULL,'2026-08-16 21:39:07'),(25,NULL,'2026-08-17','JNL-RCP-1786987746633-1','member_payment',NULL,'Member payment COOP-0045','posted',1,NULL,1,'2026-08-17 18:29:10',NULL,'2026-08-17 17:29:06'),(26,NULL,'2026-08-18','JNL-RCP-1787004077313-1','member_payment',NULL,'Member payment COOP-0045','posted',1,NULL,1,'2026-08-17 23:01:19',NULL,'2026-08-17 22:01:17'),(27,NULL,'2026-08-18','JNL-RCP-1787066523701-2','member_payment',NULL,'Member payment COOP-0001','posted',1,NULL,1,'2026-08-18 16:22:12',NULL,'2026-08-18 15:22:03'),(28,NULL,'2026-08-20','JNL-1787232970852-2','loan_disbursement',2,'Interest-free loan disbursement IFL-1787232687277','posted',1,NULL,1,'2026-08-20 14:36:15',NULL,'2026-08-20 13:36:10'),(29,NULL,'2026-08-20','INT-ACT-1787235649129-2','internal_business_activation',2,'Internal business activation INT-1787233895859-1','posted',1,NULL,1,'2026-08-20 15:20:49',NULL,'2026-08-20 14:20:49');
/*!40000 ALTER TABLE `journal_entries` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `journal_line_items`
--

DROP TABLE IF EXISTS `journal_line_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `journal_line_items` (
  `line_id` bigint NOT NULL AUTO_INCREMENT,
  `journal_id` bigint NOT NULL,
  `account_id` int NOT NULL,
  `member_id` bigint DEFAULT NULL,
  `description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `debit` decimal(18,2) NOT NULL DEFAULT '0.00',
  `credit` decimal(18,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`line_id`),
  KEY `fk_journal_line_journal` (`journal_id`),
  KEY `idx_journal_line_account` (`account_id`),
  KEY `idx_journal_line_member` (`member_id`),
  CONSTRAINT `fk_journal_line_account` FOREIGN KEY (`account_id`) REFERENCES `chart_of_accounts` (`account_id`),
  CONSTRAINT `fk_journal_line_journal` FOREIGN KEY (`journal_id`) REFERENCES `journal_entries` (`journal_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_journal_line_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `chk_journal_line_side` CHECK ((((`debit` > 0) and (`credit` = 0)) or ((`credit` > 0) and (`debit` = 0))))
) ENGINE=InnoDB AUTO_INCREMENT=125 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `journal_line_items`
--

LOCK TABLES `journal_line_items` WRITE;
/*!40000 ALTER TABLE `journal_line_items` DISABLE KEYS */;
INSERT INTO `journal_line_items` VALUES (1,1,3,3,'Interest-free loan receivable IFL-1786534185320',300000.00,0.00),(2,1,1,3,'Interest-free loan disbursement IFL-1786534185320',0.00,300000.00),(3,2,1,3,'Loan repayment received IFL-1786534185320',25000.00,0.00),(4,2,3,3,'Loan receivable reduction IFL-1786534185320',0.00,25000.00),(5,3,31,3,'Internal Business Receivable INT-1786538228659-3',550000.00,0.00),(6,3,1,3,'Cost of item for INT-1786538228659-3',0.00,500000.00),(7,3,7,3,'10% Internal Business Profit INT-1786538228659-3',0.00,50000.00),(8,4,45,3,'Payment received from COOP-0003',50000.00,0.00),(9,4,44,3,'Feasibility/Fine Levy',0.00,50.00),(10,4,47,3,'Development Levy 2026-08',0.00,300.00),(11,4,6,3,'Required Share Capital Contribution',0.00,20000.00),(12,4,5,3,'Target Savings Contribution',0.00,10000.00),(13,4,4,3,'Ordinary Savings Contribution',0.00,19650.00),(14,5,45,3,'Payment received from COOP-0003',50000.00,0.00),(15,5,44,3,'Feasibility/Fine Levy',0.00,50.00),(16,5,5,3,'Target Savings Contribution',0.00,10000.00),(17,5,4,3,'Ordinary Savings Contribution',0.00,39950.00),(18,6,45,3,'Payment received from COOP-0003',50000.00,0.00),(19,6,44,3,'Feasibility/Fine Levy',0.00,50.00),(20,6,5,3,'Target Savings Contribution',0.00,10000.00),(21,6,4,3,'Ordinary Savings Contribution',0.00,39950.00),(22,7,45,3,'Payment received from COOP-0003',50000.00,0.00),(23,7,44,3,'Feasibility/Fine Levy',0.00,50.00),(24,7,3,3,'Loan repayment IFL-1786534185320',0.00,25000.00),(25,7,31,3,'Internal Business repayment INT-1786538228659-3',0.00,24950.00),(26,8,45,3,'Payment received from COOP-0003',60000.00,0.00),(28,8,31,3,'Internal Business repayment INT-1786538228659-3',0.00,30050.00),(29,8,31,3,'Internal Business repayment INT-1786538228659-3',0.00,29950.00),(30,9,45,3,'Payment received from COOP-0003',70000.00,0.00),(31,9,31,3,'Internal Business repayment INT-1786538228659-3',0.00,25050.00),(32,9,5,3,'Target Savings Contribution',0.00,10000.00),(33,9,4,3,'Ordinary Savings Contribution',0.00,34950.00),(34,10,45,3,'Payment received from COOP-0003',70000.00,0.00),(35,10,5,3,'Target Savings Contribution',0.00,10000.00),(36,10,4,3,'Ordinary Savings Contribution',0.00,60000.00),(37,11,45,3,'Payment received from COOP-0003',70000.00,0.00),(38,11,3,3,'Voluntary loan prepayment IFL-1786534185320',0.00,25000.00),(39,11,3,3,'Voluntary loan prepayment IFL-1786534185320',0.00,15000.00),(40,11,5,3,'Target Savings Contribution',0.00,10000.00),(41,11,4,3,'Ordinary Savings Contribution',0.00,20000.00),(42,12,45,3,'Payment received from COOP-0003',70000.00,0.00),(43,12,31,3,'Voluntary Internal Business prepayment INT-1786538228659-3',0.00,55000.00),(44,12,31,3,'Voluntary Internal Business prepayment INT-1786538228659-3',0.00,15000.00),(45,13,45,3,'Payment received from COOP-0003',90000.00,0.00),(46,13,31,3,'Voluntary Internal Business prepayment INT-1786538228659-3',0.00,40000.00),(47,13,31,3,'Voluntary Internal Business prepayment INT-1786538228659-3',0.00,30000.00),(48,13,5,3,'Target Savings Contribution',0.00,10000.00),(49,13,4,3,'Ordinary Savings Contribution',0.00,10000.00),(50,14,45,3,'Reversal: Payment received from COOP-0003',0.00,70000.00),(51,14,5,3,'Reversal: Target Savings Contribution',10000.00,0.00),(52,14,4,3,'Reversal: Ordinary Savings Contribution',60000.00,0.00),(53,15,47,NULL,'Development Levy Receivable - September 2026',900.00,0.00),(54,15,43,NULL,'Development Levy Income - September 2026',0.00,900.00),(55,16,45,3,'Payment received from COOP-0003',1000.00,0.00),(56,16,47,3,'Development Levy 2026-09',0.00,300.00),(57,16,4,3,'Ordinary Savings Contribution',0.00,700.00),(80,21,46,3,'Payment received from COOP-0003',50000.00,0.00),(81,21,44,3,'Feasibility/Fine Levy - July 2026',0.00,50.00),(82,21,3,3,'Voluntary loan prepayment IFL-1786534185320',0.00,10000.00),(83,21,3,3,'Voluntary loan prepayment IFL-1786534185320',0.00,5000.00),(84,21,31,3,'Voluntary Internal Business prepayment INT-1786538228659-3',0.00,25000.00),(85,21,4,3,'Ordinary Savings Contribution',0.00,9950.00),(93,23,46,2,'Payment received from COOP-0001',200000.00,0.00),(94,23,44,2,'Feasibility/Fine Levy - July 2026',0.00,50.00),(95,23,47,2,'Development Levy 2026-08',0.00,300.00),(96,23,47,2,'Development Levy 2026-09',0.00,300.00),(97,23,48,2,'Registration Fee',0.00,1000.00),(98,23,49,2,'Bylaw Fee',0.00,500.00),(99,23,50,2,'Passbook Fee',0.00,500.00),(100,23,6,2,'Required Share Capital Contribution',0.00,20000.00),(101,23,5,2,'Target Savings Contribution',0.00,50000.00),(102,23,4,2,'Ordinary Savings Contribution',0.00,127350.00),(103,24,46,1,'Payment received from COOP-0045',500000.00,0.00),(104,24,44,1,'Feasibility/Fine Levy - July 2026',0.00,50.00),(105,24,47,1,'Development Levy 2026-08',0.00,300.00),(107,24,48,1,'Registration Fee',0.00,1000.00),(108,24,49,1,'Bylaw Fee',0.00,500.00),(109,24,50,1,'Passbook Fee',0.00,500.00),(110,24,6,1,'Required Share Capital Contribution',0.00,20000.00),(111,24,5,1,'Target Savings Contribution',0.00,50000.00),(112,24,4,1,'Ordinary Savings Contribution',0.00,427650.00),(113,25,45,1,'Payment received from COOP-0045',160000.00,0.00),(114,25,5,1,'Target Savings Contribution',0.00,10000.00),(115,25,4,1,'Ordinary Savings Contribution',0.00,150000.00),(116,26,45,1,'Payment received from COOP-0045',5000.00,0.00),(117,26,4,1,'Ordinary Savings Contribution',0.00,5000.00),(118,27,46,2,'Payment received from COOP-0001',1000000.00,0.00),(119,27,4,2,'Ordinary Savings Contribution',0.00,1000000.00),(120,28,3,2,'Interest-free loan receivable IFL-1787232687277',2000000.00,0.00),(121,28,45,2,'Interest-free loan disbursement IFL-1787232687277',0.00,2000000.00),(122,29,31,1,'Internal Business Receivable INT-1787233895859-1',220000.00,0.00),(123,29,45,1,'Cost of item for INT-1787233895859-1',0.00,200000.00),(124,29,7,1,'10% Internal Business Profit INT-1787233895859-1',0.00,20000.00);
/*!40000 ALTER TABLE `journal_line_items` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_account_types`
--

DROP TABLE IF EXISTS `member_account_types`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_account_types` (
  `account_type_id` int NOT NULL AUTO_INCREMENT,
  `code` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `category` enum('savings','share_capital','target_savings','financing','receivable','other') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `allows_debit_balance` tinyint(1) NOT NULL DEFAULT '0',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`account_type_id`),
  UNIQUE KEY `code` (`code`)
) ENGINE=InnoDB AUTO_INCREMENT=9 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_account_types`
--

LOCK TABLES `member_account_types` WRITE;
/*!40000 ALTER TABLE `member_account_types` DISABLE KEYS */;
INSERT INTO `member_account_types` VALUES (1,'ORD_SAV','Ordinary Savings','savings',0,1),(2,'TGT_SAV','Target Savings','target_savings',0,1),(3,'SHARES','Share Capital','share_capital',0,1),(4,'FIN_REC','Financing Receivable','financing',1,1),(5,'ORD-SAV','Ordinary Savings','savings',0,1),(6,'TGT-SAV','Target Savings','target_savings',0,1),(7,'SHARE','Share Capital','share_capital',0,1),(8,'FIN-REC','Financing Receivable','receivable',1,1);
/*!40000 ALTER TABLE `member_account_types` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_accounts`
--

DROP TABLE IF EXISTS `member_accounts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_accounts` (
  `member_account_id` bigint NOT NULL AUTO_INCREMENT,
  `member_id` bigint NOT NULL,
  `account_type_id` int NOT NULL,
  `account_no` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `opened_date` date NOT NULL,
  `closed_date` date DEFAULT NULL,
  `status` enum('active','frozen','closed') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  PRIMARY KEY (`member_account_id`),
  UNIQUE KEY `account_no` (`account_no`),
  UNIQUE KEY `uq_member_account_type` (`member_id`,`account_type_id`),
  KEY `fk_member_account_type` (`account_type_id`),
  KEY `idx_member_accounts_member` (`member_id`),
  CONSTRAINT `fk_member_account_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `fk_member_account_type` FOREIGN KEY (`account_type_id`) REFERENCES `member_account_types` (`account_type_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_accounts`
--

LOCK TABLES `member_accounts` WRITE;
/*!40000 ALTER TABLE `member_accounts` DISABLE KEYS */;
INSERT INTO `member_accounts` VALUES (1,2,1,'COOP-0001-ORD-SAV','2026-08-12',NULL,'active'),(2,2,3,'COOP-0001-SHARE','2026-08-12',NULL,'active'),(3,2,2,'COOP-0001-TGT-SAV','2026-08-12',NULL,'active'),(4,3,1,'COOP-0003-ORD_SAV','2026-08-12',NULL,'active'),(5,3,3,'COOP-0003-SHARES','2026-08-12',NULL,'active'),(6,3,2,'COOP-0003-TGT_SAV','2026-08-12',NULL,'active'),(7,1,1,'COOP-0045-ORD','2026-08-16',NULL,'active'),(8,1,2,'COOP-0045-TGT','2026-08-16',NULL,'active'),(9,1,3,'COOP-0045-SHR','2026-08-16',NULL,'active');
/*!40000 ALTER TABLE `member_accounts` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_distributions`
--

DROP TABLE IF EXISTS `member_distributions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_distributions` (
  `member_distribution_id` bigint NOT NULL AUTO_INCREMENT,
  `distribution_run_id` bigint NOT NULL,
  `member_id` bigint NOT NULL,
  `basis_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `distribution_amount` decimal(18,2) NOT NULL,
  `payment_mode` enum('cash','bank','credit_savings','credit_shares','offset_financing') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('pending','posted','paid','withheld') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `paid_date` date DEFAULT NULL,
  PRIMARY KEY (`member_distribution_id`),
  UNIQUE KEY `uq_distribution_member` (`distribution_run_id`,`member_id`),
  KEY `fk_member_dist_member` (`member_id`),
  CONSTRAINT `fk_member_dist_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `fk_member_dist_run` FOREIGN KEY (`distribution_run_id`) REFERENCES `distribution_runs` (`distribution_run_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_distributions`
--

LOCK TABLES `member_distributions` WRITE;
/*!40000 ALTER TABLE `member_distributions` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_distributions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_ledger_entries`
--

DROP TABLE IF EXISTS `member_ledger_entries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_ledger_entries` (
  `member_ledger_id` bigint NOT NULL AUTO_INCREMENT,
  `member_account_id` bigint NOT NULL,
  `transaction_date` datetime NOT NULL,
  `value_date` date NOT NULL,
  `direction` enum('debit','credit') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `amount` decimal(18,2) NOT NULL,
  `reference_no` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_type` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_id` bigint DEFAULT NULL,
  `narration` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`member_ledger_id`),
  KEY `idx_member_ledger_account_date` (`member_account_id`,`value_date`),
  KEY `idx_member_ledger_reference` (`reference_no`),
  CONSTRAINT `fk_member_ledger_account` FOREIGN KEY (`member_account_id`) REFERENCES `member_accounts` (`member_account_id`),
  CONSTRAINT `chk_member_ledger_amount` CHECK ((`amount` > 0))
) ENGINE=InnoDB AUTO_INCREMENT=30 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_ledger_entries`
--

LOCK TABLES `member_ledger_entries` WRITE;
/*!40000 ALTER TABLE `member_ledger_entries` DISABLE KEYS */;
INSERT INTO `member_ledger_entries` VALUES (1,5,'2026-08-13 00:00:00','2026-08-13','credit',20000.00,'RCP-1786653565733-3','receipt',2,'Required Share Capital Contribution','2026-08-13 20:39:28'),(2,6,'2026-08-13 00:00:00','2026-08-13','credit',10000.00,'RCP-1786653565733-3','receipt',2,'Target Savings Contribution','2026-08-13 20:39:29'),(3,4,'2026-08-13 00:00:00','2026-08-13','credit',19650.00,'RCP-1786653565733-3','receipt',2,'Ordinary Savings Contribution','2026-08-13 20:39:29'),(4,6,'2026-08-13 00:00:00','2026-08-13','credit',10000.00,'RCP-1786654449284-3','receipt',3,'Target Savings Contribution','2026-08-13 20:54:09'),(5,4,'2026-08-13 00:00:00','2026-08-13','credit',39950.00,'RCP-1786654449284-3','receipt',3,'Ordinary Savings Contribution','2026-08-13 20:54:09'),(6,6,'2026-08-13 00:00:00','2026-08-13','credit',10000.00,'RCP-1786654867399-3','receipt',4,'Target Savings Contribution','2026-08-13 21:01:07'),(7,4,'2026-08-13 00:00:00','2026-08-13','credit',39950.00,'RCP-1786654867399-3','receipt',4,'Ordinary Savings Contribution','2026-08-13 21:01:07'),(8,6,'2026-10-10 00:00:00','2026-10-10','credit',10000.00,'RCP-1786802916338-3','receipt',7,'Target Savings Contribution','2026-08-15 14:08:36'),(9,4,'2026-10-10 00:00:00','2026-10-10','credit',34950.00,'RCP-1786802916338-3','receipt',7,'Ordinary Savings Contribution','2026-08-15 14:08:37'),(10,6,'2026-10-10 00:00:00','2026-10-10','credit',10000.00,'RCP-1786803588620-3','receipt',8,'Target Savings Contribution','2026-08-15 14:19:49'),(11,4,'2026-10-10 00:00:00','2026-10-10','credit',60000.00,'RCP-1786803588620-3','receipt',8,'Ordinary Savings Contribution','2026-08-15 14:19:49'),(12,6,'2026-10-10 00:00:00','2026-10-10','credit',10000.00,'RCP-1786808638194-3','receipt',9,'Target Savings Contribution','2026-08-15 15:44:01'),(13,4,'2026-10-10 00:00:00','2026-10-10','credit',20000.00,'RCP-1786808638194-3','receipt',9,'Ordinary Savings Contribution','2026-08-15 15:44:01'),(14,6,'2026-10-15 00:00:00','2026-10-15','credit',10000.00,'RCP-1786810792078-3','receipt',11,'Target Savings Contribution','2026-08-15 16:19:53'),(15,4,'2026-10-15 00:00:00','2026-10-15','credit',10000.00,'RCP-1786810792078-3','receipt',11,'Ordinary Savings Contribution','2026-08-15 16:19:53'),(16,4,'2026-08-16 12:25:39','2026-08-16','debit',60000.00,'REV-RCP-1786803588620-3-1786879538929','receipt_reversal',8,'Reversal of RCP-1786803588620-3','2026-08-16 11:25:39'),(17,6,'2026-08-16 12:25:40','2026-08-16','debit',10000.00,'REV-RCP-1786803588620-3-1786879538929','receipt_reversal',8,'Reversal of RCP-1786803588620-3','2026-08-16 11:25:40'),(18,4,'2026-10-18 00:00:00','2026-10-18','credit',700.00,'RCP-1786883006694-3','receipt',12,'Ordinary Savings Contribution','2026-08-16 12:23:27'),(19,4,'2026-08-16 00:00:00','2026-08-16','credit',9950.00,'RCP-1786915632214-3','receipt',17,'Ordinary Savings Contribution','2026-08-16 21:27:17'),(20,2,'2026-08-16 00:00:00','2026-08-16','credit',20000.00,'RCP-1786916227417-2','receipt',19,'Required Share Capital Contribution','2026-08-16 21:37:11'),(21,3,'2026-08-16 00:00:00','2026-08-16','credit',50000.00,'RCP-1786916227417-2','receipt',19,'Target Savings Contribution','2026-08-16 21:37:11'),(22,1,'2026-08-16 00:00:00','2026-08-16','credit',127350.00,'RCP-1786916227417-2','receipt',19,'Ordinary Savings Contribution','2026-08-16 21:37:11'),(23,9,'2026-08-16 00:00:00','2026-08-16','credit',20000.00,'RCP-1786916347726-1','receipt',20,'Required Share Capital Contribution','2026-08-16 21:39:07'),(24,8,'2026-08-16 00:00:00','2026-08-16','credit',50000.00,'RCP-1786916347726-1','receipt',20,'Target Savings Contribution','2026-08-16 21:39:07'),(25,7,'2026-08-16 00:00:00','2026-08-16','credit',427650.00,'RCP-1786916347726-1','receipt',20,'Ordinary Savings Contribution','2026-08-16 21:39:07'),(26,8,'2026-08-17 00:00:00','2026-08-17','credit',10000.00,'RCP-1786987746633-1','receipt',21,'Target Savings Contribution','2026-08-17 17:29:09'),(27,7,'2026-08-17 00:00:00','2026-08-17','credit',150000.00,'RCP-1786987746633-1','receipt',21,'Ordinary Savings Contribution','2026-08-17 17:29:09'),(28,7,'2026-08-18 00:00:00','2026-08-18','credit',5000.00,'RCP-1787004077313-1','receipt',22,'Ordinary Savings Contribution','2026-08-17 22:01:18'),(29,1,'2026-08-18 00:00:00','2026-08-18','credit',1000000.00,'RCP-1787066523701-2','receipt',23,'Ordinary Savings Contribution','2026-08-18 15:22:11');
/*!40000 ALTER TABLE `member_ledger_entries` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_monthly_levies`
--

DROP TABLE IF EXISTS `member_monthly_levies`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_monthly_levies` (
  `levy_id` bigint NOT NULL AUTO_INCREMENT,
  `member_id` bigint NOT NULL,
  `period_year` smallint NOT NULL,
  `period_month` tinyint NOT NULL,
  `development_levy_due` decimal(18,2) NOT NULL DEFAULT '300.00',
  `development_levy_paid` decimal(18,2) NOT NULL DEFAULT '0.00',
  `status` enum('unpaid','partially_paid','paid') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'unpaid',
  `paid_date` date DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`levy_id`),
  UNIQUE KEY `uq_member_monthly_levy` (`member_id`,`period_year`,`period_month`),
  KEY `idx_levy_period` (`period_year`,`period_month`,`status`),
  KEY `idx_levy_member_status` (`member_id`,`status`),
  CONSTRAINT `fk_monthly_levy_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `chk_development_levy_due` CHECK ((`development_levy_due` >= 0)),
  CONSTRAINT `chk_development_levy_paid` CHECK ((`development_levy_paid` >= 0)),
  CONSTRAINT `chk_levy_month` CHECK ((`period_month` between 1 and 12))
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_monthly_levies`
--

LOCK TABLES `member_monthly_levies` WRITE;
/*!40000 ALTER TABLE `member_monthly_levies` DISABLE KEYS */;
INSERT INTO `member_monthly_levies` VALUES (1,1,2026,7,300.00,300.00,'paid','2026-08-16','2026-08-12 19:56:22','2026-08-17 18:17:32'),(2,2,2026,8,300.00,300.00,'paid','2026-08-16','2026-08-12 19:56:22','2026-08-16 21:37:10'),(3,3,2026,7,300.00,300.00,'paid','2026-08-13','2026-08-12 19:56:22','2026-08-16 16:41:58'),(4,1,2026,9,300.00,0.00,'unpaid',NULL,'2026-08-16 12:14:59','2026-08-17 18:17:33'),(5,2,2026,9,300.00,300.00,'paid','2026-08-16','2026-08-16 12:15:00','2026-08-16 21:37:10'),(6,3,2026,9,300.00,300.00,'paid','2026-10-18','2026-08-16 12:15:00','2026-08-16 12:23:27'),(7,1,2026,8,300.00,0.00,'unpaid',NULL,'2026-08-17 18:48:08','2026-08-17 18:48:08');
/*!40000 ALTER TABLE `member_monthly_levies` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_next_of_kin`
--

DROP TABLE IF EXISTS `member_next_of_kin`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_next_of_kin` (
  `next_of_kin_id` bigint NOT NULL AUTO_INCREMENT,
  `member_id` bigint NOT NULL,
  `full_name` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `relationship` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone` varchar(25) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `address` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `is_primary` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`next_of_kin_id`),
  KEY `fk_nok_member` (`member_id`),
  CONSTRAINT `fk_nok_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_next_of_kin`
--

LOCK TABLES `member_next_of_kin` WRITE;
/*!40000 ALTER TABLE `member_next_of_kin` DISABLE KEYS */;
/*!40000 ALTER TABLE `member_next_of_kin` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_onboarding_charges`
--

DROP TABLE IF EXISTS `member_onboarding_charges`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_onboarding_charges` (
  `onboarding_charge_id` bigint NOT NULL AUTO_INCREMENT,
  `member_id` bigint NOT NULL,
  `charge_type` enum('registration_fee','bylaw_fee','passbook_fee') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `amount_due` decimal(18,2) NOT NULL,
  `amount_paid` decimal(18,2) NOT NULL DEFAULT '0.00',
  `status` enum('unpaid','partially_paid','paid','waived') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'unpaid',
  `paid_date` date DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`onboarding_charge_id`),
  UNIQUE KEY `uq_member_onboarding_charge` (`member_id`,`charge_type`),
  KEY `idx_onboarding_member_status` (`member_id`,`status`),
  CONSTRAINT `fk_onboarding_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `chk_onboarding_due` CHECK ((`amount_due` >= 0)),
  CONSTRAINT `chk_onboarding_paid` CHECK ((`amount_paid` >= 0))
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_onboarding_charges`
--

LOCK TABLES `member_onboarding_charges` WRITE;
/*!40000 ALTER TABLE `member_onboarding_charges` DISABLE KEYS */;
INSERT INTO `member_onboarding_charges` VALUES (1,1,'registration_fee',1000.00,1000.00,'paid','2026-08-16','2026-08-12 21:41:03','2026-08-16 21:39:07'),(2,2,'registration_fee',1000.00,1000.00,'paid','2026-08-16','2026-08-12 21:41:03','2026-08-16 21:37:11'),(3,3,'registration_fee',1000.00,1000.00,'paid','2026-08-12','2026-08-12 21:41:03','2026-08-12 21:42:03'),(4,1,'bylaw_fee',500.00,500.00,'paid','2026-08-16','2026-08-12 21:41:16','2026-08-16 21:39:07'),(5,2,'bylaw_fee',500.00,500.00,'paid','2026-08-16','2026-08-12 21:41:16','2026-08-16 21:37:11'),(6,3,'bylaw_fee',500.00,500.00,'paid','2026-08-12','2026-08-12 21:41:16','2026-08-12 21:42:03'),(7,1,'passbook_fee',500.00,500.00,'paid','2026-08-16','2026-08-12 21:41:26','2026-08-16 21:39:07'),(8,2,'passbook_fee',500.00,500.00,'paid','2026-08-16','2026-08-12 21:41:26','2026-08-16 21:37:11'),(9,3,'passbook_fee',500.00,500.00,'paid','2026-08-12','2026-08-12 21:41:26','2026-08-12 21:42:03');
/*!40000 ALTER TABLE `member_onboarding_charges` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `member_period_fees`
--

DROP TABLE IF EXISTS `member_period_fees`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `member_period_fees` (
  `member_period_fee_id` bigint NOT NULL AUTO_INCREMENT,
  `member_id` bigint NOT NULL,
  `period_id` int NOT NULL,
  `feasibility_fee_due` decimal(18,2) NOT NULL DEFAULT '50.00',
  `feasibility_fee_paid` decimal(18,2) NOT NULL DEFAULT '0.00',
  `status` enum('not_triggered','partially_paid','paid') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'not_triggered',
  `first_payment_date` date DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`member_period_fee_id`),
  UNIQUE KEY `uq_member_period_fee` (`member_id`,`period_id`),
  KEY `fk_period_fee_period` (`period_id`),
  CONSTRAINT `fk_period_fee_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `fk_period_fee_period` FOREIGN KEY (`period_id`) REFERENCES `cooperative_periods` (`period_id`)
) ENGINE=InnoDB AUTO_INCREMENT=9 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `member_period_fees`
--

LOCK TABLES `member_period_fees` WRITE;
/*!40000 ALTER TABLE `member_period_fees` DISABLE KEYS */;
INSERT INTO `member_period_fees` VALUES (1,3,3,50.00,50.00,'paid','2026-10-01','2026-08-15 13:30:42','2026-08-16 15:33:04'),(5,3,1,50.00,50.00,'paid','2026-08-16','2026-08-16 21:27:13','2026-08-16 21:27:13'),(7,2,1,50.00,50.00,'paid','2026-08-16','2026-08-16 21:37:08','2026-08-16 21:37:09'),(8,1,1,50.00,50.00,'paid','2026-08-16','2026-08-16 21:39:07','2026-08-16 21:39:07');
/*!40000 ALTER TABLE `member_period_fees` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `members`
--

DROP TABLE IF EXISTS `members`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `members` (
  `member_id` bigint NOT NULL AUTO_INCREMENT,
  `branch_id` int DEFAULT NULL,
  `membership_no` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `first_name` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `middle_name` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `last_name` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `phone` varchar(25) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `gender` enum('male','female','other','prefer_not_to_say') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `date_of_birth` date DEFAULT NULL,
  `address` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `occupation` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `employer` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `joined_date` date NOT NULL,
  `status` enum('pending','active','suspended','withdrawn','deceased') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `exit_date` date DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `rank_id` int DEFAULT NULL,
  `actual_monthly_salary` decimal(18,2) DEFAULT NULL,
  PRIMARY KEY (`member_id`),
  UNIQUE KEY `membership_no` (`membership_no`),
  UNIQUE KEY `phone` (`phone`),
  UNIQUE KEY `email` (`email`),
  KEY `fk_members_branch` (`branch_id`),
  KEY `idx_members_name` (`last_name`,`first_name`),
  KEY `idx_members_status` (`status`),
  KEY `fk_member_nis_rank` (`rank_id`),
  CONSTRAINT `fk_member_nis_rank` FOREIGN KEY (`rank_id`) REFERENCES `nis_ranks` (`rank_id`),
  CONSTRAINT `fk_members_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`branch_id`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `members`
--

LOCK TABLES `members` WRITE;
/*!40000 ALTER TABLE `members` DISABLE KEYS */;
INSERT INTO `members` VALUES (1,1,'COOP-0045','LASISI',NULL,'AKEEM','08060109673','akeemlasisi407@gmail.com','male',NULL,NULL,NULL,NULL,'2019-08-12','active',NULL,'2026-08-12 00:15:15','2026-08-17 17:10:00',8,235720.59),(2,1,'COOP-0001','ISHQ',NULL,'JIMOH','08000000001','member1@example.com','male',NULL,NULL,NULL,NULL,'2026-08-12','active',NULL,'2026-08-12 00:48:22','2026-08-17 17:10:39',13,298710.60),(3,1,'COOP-0003','Amina','Yusuf','Ibrahim','08000000022','amina@example.com','female','1990-05-15','Nigeria','Civil Servant','Federal Government','2026-08-12','active',NULL,'2026-08-12 09:32:36','2026-08-13 12:49:42',11,NULL);
/*!40000 ALTER TABLE `members` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `monthly_account_book`
--

DROP TABLE IF EXISTS `monthly_account_book`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `monthly_account_book` (
  `monthly_book_id` bigint NOT NULL AUTO_INCREMENT,
  `batch_id` bigint NOT NULL,
  `member_id` bigint NOT NULL,
  `savings_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `target_savings_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `shares_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `financing_repayment_amount` decimal(18,2) NOT NULL DEFAULT '0.00',
  `admin_charges` decimal(18,2) NOT NULL DEFAULT '0.00',
  `other_charges` decimal(18,2) NOT NULL DEFAULT '0.00',
  `total_due` decimal(18,2) GENERATED ALWAYS AS ((((((`savings_amount` + `target_savings_amount`) + `shares_amount`) + `financing_repayment_amount`) + `admin_charges`) + `other_charges`)) STORED,
  `amount_paid` decimal(18,2) NOT NULL DEFAULT '0.00',
  `payment_status` enum('unpaid','partially_paid','paid','waived') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'unpaid',
  `payment_date` date DEFAULT NULL,
  PRIMARY KEY (`monthly_book_id`),
  UNIQUE KEY `uq_batch_member` (`batch_id`,`member_id`),
  KEY `idx_monthly_member` (`member_id`),
  CONSTRAINT `fk_monthly_batch` FOREIGN KEY (`batch_id`) REFERENCES `monthly_batches` (`batch_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_monthly_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `monthly_account_book`
--

LOCK TABLES `monthly_account_book` WRITE;
/*!40000 ALTER TABLE `monthly_account_book` DISABLE KEYS */;
/*!40000 ALTER TABLE `monthly_account_book` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `monthly_batches`
--

DROP TABLE IF EXISTS `monthly_batches`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `monthly_batches` (
  `batch_id` bigint NOT NULL AUTO_INCREMENT,
  `branch_id` int DEFAULT NULL,
  `period_month` tinyint NOT NULL,
  `period_year` smallint NOT NULL,
  `batch_reference` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('draft','generated','approved','posted','closed') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'draft',
  `generated_at` datetime DEFAULT NULL,
  `approved_at` datetime DEFAULT NULL,
  `posted_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`batch_id`),
  UNIQUE KEY `batch_reference` (`batch_reference`),
  UNIQUE KEY `uq_branch_period` (`branch_id`,`period_month`,`period_year`),
  CONSTRAINT `fk_batch_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`branch_id`),
  CONSTRAINT `chk_batch_month` CHECK ((`period_month` between 1 and 12))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `monthly_batches`
--

LOCK TABLES `monthly_batches` WRITE;
/*!40000 ALTER TABLE `monthly_batches` DISABLE KEYS */;
/*!40000 ALTER TABLE `monthly_batches` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `nis_ranks`
--

DROP TABLE IF EXISTS `nis_ranks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `nis_ranks` (
  `rank_id` int NOT NULL AUTO_INCREMENT,
  `rank_code` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `rank_name` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `minimum_salary` decimal(18,2) NOT NULL,
  `maximum_salary` decimal(18,2) NOT NULL,
  `eligibility_salary` decimal(18,2) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`rank_id`),
  UNIQUE KEY `rank_code` (`rank_code`),
  CONSTRAINT `chk_nis_rank_salary` CHECK (((`minimum_salary` > 0) and (`maximum_salary` >= `minimum_salary`) and (`eligibility_salary` >= `minimum_salary`) and (`eligibility_salary` <= `maximum_salary`)))
) ENGINE=InnoDB AUTO_INCREMENT=15 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `nis_ranks`
--

LOCK TABLES `nis_ranks` WRITE;
/*!40000 ALTER TABLE `nis_ranks` DISABLE KEYS */;
INSERT INTO `nis_ranks` VALUES (3,'IA3','Immigration Assistant 3',110000.00,112700.00,110000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(4,'IA2','Immigration Assistant 2',113000.00,116000.00,113000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(5,'IA1','Immigration Assistant 1',116000.00,118700.00,116000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(6,'AII','Assistant Inspector of Immigration',125000.00,130000.00,125000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(7,'II','Inspector of Immigration',148000.00,152000.00,148000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(8,'ASI2','Assistant Superintendent of Immigration 2',233000.00,236000.00,233000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(9,'ASI1','Assistant Superintendent of Immigration 1',240000.00,245000.00,240000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(10,'DSI','Deputy Superintendent of Immigration',260000.00,265000.00,260000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(11,'SI','Superintendent of Immigration',270000.00,285000.00,270000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(12,'CSI','Chief Superintendent of Immigration',286000.00,292000.00,286000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(13,'ACI','Assistant Comptroller of Immigration',295000.00,305000.00,295000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32'),(14,'DCI','Deputy Comptroller of Immigration',309000.00,315000.00,309000.00,1,'2026-08-13 12:18:32','2026-08-13 12:18:32');
/*!40000 ALTER TABLE `nis_ranks` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `notification_queue`
--

DROP TABLE IF EXISTS `notification_queue`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `notification_queue` (
  `notification_id` bigint NOT NULL AUTO_INCREMENT,
  `member_id` bigint DEFAULT NULL,
  `channel` enum('sms','email','push','in_app') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `recipient` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `subject` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `message` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('queued','sent','failed','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'queued',
  `scheduled_at` datetime DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `retry_count` int NOT NULL DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`notification_id`),
  KEY `fk_notification_member` (`member_id`),
  KEY `idx_notification_status` (`status`,`scheduled_at`),
  CONSTRAINT `fk_notification_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `notification_queue`
--

LOCK TABLES `notification_queue` WRITE;
/*!40000 ALTER TABLE `notification_queue` DISABLE KEYS */;
/*!40000 ALTER TABLE `notification_queue` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `payment_methods`
--

DROP TABLE IF EXISTS `payment_methods`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `payment_methods` (
  `payment_method_id` int NOT NULL AUTO_INCREMENT,
  `code` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`payment_method_id`),
  UNIQUE KEY `code` (`code`)
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `payment_methods`
--

LOCK TABLES `payment_methods` WRITE;
/*!40000 ALTER TABLE `payment_methods` DISABLE KEYS */;
INSERT INTO `payment_methods` VALUES (1,'CASH','Cash',1),(2,'BANK','Bank Transfer',1),(3,'POS','POS',1),(4,'CHECKOFF','Payroll Check-off',1),(9,'CHEQUE','Cheque',1);
/*!40000 ALTER TABLE `payment_methods` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `permissions`
--

DROP TABLE IF EXISTS `permissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `permissions` (
  `permission_id` int NOT NULL AUTO_INCREMENT,
  `permission_code` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`permission_id`),
  UNIQUE KEY `permission_code` (`permission_code`)
) ENGINE=InnoDB AUTO_INCREMENT=33 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `permissions`
--

LOCK TABLES `permissions` WRITE;
/*!40000 ALTER TABLE `permissions` DISABLE KEYS */;
INSERT INTO `permissions` VALUES (1,'members.read','View members'),(2,'members.write','Create/update members'),(3,'financing.read','View financing'),(4,'financing.write','Create/update financing'),(5,'financing.approve','Approve financing'),(6,'receipts.create','Create receipts'),(7,'disbursements.create','Create disbursements'),(8,'journal.create','Create journals'),(9,'journal.approve','Approve journals'),(10,'journal.post','Post journals'),(11,'reports.view','View financial and operational reports'),(12,'admin.manage','Manage users, roles and settings'),(13,'MEMBER_VIEW','View members'),(14,'MEMBER_CREATE','Register new members'),(15,'MEMBER_UPDATE','Update member information'),(16,'SAVINGS_VIEW','View member savings'),(17,'SAVINGS_POST','Post savings transactions'),(18,'FINANCING_VIEW','View financing accounts'),(19,'FINANCING_CREATE','Create financing applications'),(20,'FINANCING_APPROVE','Approve financing applications'),(21,'FINANCING_DISBURSE','Disburse approved financing'),(22,'RECEIPT_CREATE','Create receipts'),(23,'PAYMENT_CREATE','Create payments'),(24,'JOURNAL_VIEW','View journal entries'),(25,'JOURNAL_CREATE','Create journal entries'),(26,'JOURNAL_APPROVE','Approve journal entries'),(27,'JOURNAL_POST','Post journal entries'),(28,'REPORT_VIEW','View financial reports'),(29,'USER_MANAGE','Manage users'),(30,'ROLE_MANAGE','Manage roles and permissions'),(31,'AUDIT_VIEW','View audit logs'),(32,'SETTINGS_MANAGE','Manage system configuration');
/*!40000 ALTER TABLE `permissions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `receipt_allocations`
--

DROP TABLE IF EXISTS `receipt_allocations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `receipt_allocations` (
  `allocation_id` bigint NOT NULL AUTO_INCREMENT,
  `receipt_id` bigint NOT NULL,
  `allocation_type` enum('registration_fee','bylaw_fee','passbook_fee','development_levy','feasibility_levy','financing_repayment','internal_business_repayment','external_business_repayment','target_savings','shares','savings','admin_fee','other') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `member_account_id` bigint DEFAULT NULL,
  `financing_id` bigint DEFAULT NULL,
  `levy_id` bigint DEFAULT NULL,
  `business_id` bigint DEFAULT NULL,
  `amount` decimal(18,2) NOT NULL,
  `onboarding_charge_id` bigint DEFAULT NULL,
  PRIMARY KEY (`allocation_id`),
  KEY `fk_alloc_receipt` (`receipt_id`),
  KEY `fk_alloc_member_account` (`member_account_id`),
  KEY `fk_alloc_financing` (`financing_id`),
  KEY `fk_receipt_alloc_levy` (`levy_id`),
  KEY `fk_receipt_alloc_business` (`business_id`),
  KEY `fk_receipt_allocation_onboarding` (`onboarding_charge_id`),
  CONSTRAINT `fk_alloc_financing` FOREIGN KEY (`financing_id`) REFERENCES `financing_accounts` (`financing_id`),
  CONSTRAINT `fk_alloc_member_account` FOREIGN KEY (`member_account_id`) REFERENCES `member_accounts` (`member_account_id`),
  CONSTRAINT `fk_alloc_receipt` FOREIGN KEY (`receipt_id`) REFERENCES `receipts` (`receipt_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_receipt_alloc_business` FOREIGN KEY (`business_id`) REFERENCES `business_transactions` (`business_id`),
  CONSTRAINT `fk_receipt_alloc_levy` FOREIGN KEY (`levy_id`) REFERENCES `member_monthly_levies` (`levy_id`),
  CONSTRAINT `fk_receipt_allocation_onboarding` FOREIGN KEY (`onboarding_charge_id`) REFERENCES `member_onboarding_charges` (`onboarding_charge_id`),
  CONSTRAINT `chk_receipt_alloc_amount` CHECK ((`amount` > 0))
) ENGINE=InnoDB AUTO_INCREMENT=87 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `receipt_allocations`
--

LOCK TABLES `receipt_allocations` WRITE;
/*!40000 ALTER TABLE `receipt_allocations` DISABLE KEYS */;
INSERT INTO `receipt_allocations` VALUES (1,1,'financing_repayment',NULL,1,NULL,NULL,25000.00,NULL),(2,2,'feasibility_levy',NULL,NULL,NULL,NULL,50.00,NULL),(3,2,'development_levy',NULL,NULL,3,NULL,300.00,NULL),(4,2,'shares',5,NULL,NULL,NULL,20000.00,NULL),(5,2,'target_savings',6,NULL,NULL,NULL,10000.00,NULL),(6,2,'savings',4,NULL,NULL,NULL,19650.00,NULL),(7,3,'feasibility_levy',NULL,NULL,NULL,NULL,50.00,NULL),(8,3,'target_savings',6,NULL,NULL,NULL,10000.00,NULL),(9,3,'savings',4,NULL,NULL,NULL,39950.00,NULL),(10,4,'feasibility_levy',NULL,NULL,NULL,NULL,50.00,NULL),(11,4,'target_savings',6,NULL,NULL,NULL,10000.00,NULL),(12,4,'savings',4,NULL,NULL,NULL,39950.00,NULL),(13,5,'feasibility_levy',NULL,NULL,NULL,NULL,50.00,NULL),(14,5,'financing_repayment',NULL,1,NULL,NULL,25000.00,NULL),(15,5,'internal_business_repayment',NULL,NULL,NULL,1,24950.00,NULL),(17,6,'internal_business_repayment',NULL,NULL,NULL,1,30050.00,NULL),(18,6,'internal_business_repayment',NULL,NULL,NULL,1,29950.00,NULL),(19,7,'internal_business_repayment',NULL,NULL,NULL,1,25050.00,NULL),(20,7,'target_savings',6,NULL,NULL,NULL,10000.00,NULL),(21,7,'savings',4,NULL,NULL,NULL,34950.00,NULL),(22,8,'target_savings',6,NULL,NULL,NULL,10000.00,NULL),(23,8,'savings',4,NULL,NULL,NULL,60000.00,NULL),(24,9,'financing_repayment',NULL,1,NULL,NULL,25000.00,NULL),(25,9,'financing_repayment',NULL,1,NULL,NULL,15000.00,NULL),(26,9,'target_savings',6,NULL,NULL,NULL,10000.00,NULL),(27,9,'savings',4,NULL,NULL,NULL,20000.00,NULL),(28,10,'internal_business_repayment',NULL,NULL,NULL,1,55000.00,NULL),(29,10,'internal_business_repayment',NULL,NULL,NULL,1,15000.00,NULL),(30,11,'internal_business_repayment',NULL,NULL,NULL,1,40000.00,NULL),(31,11,'internal_business_repayment',NULL,NULL,NULL,1,30000.00,NULL),(32,11,'target_savings',6,NULL,NULL,NULL,10000.00,NULL),(33,11,'savings',4,NULL,NULL,NULL,10000.00,NULL),(34,12,'development_levy',NULL,NULL,6,NULL,300.00,NULL),(35,12,'savings',4,NULL,NULL,NULL,700.00,NULL),(54,17,'feasibility_levy',NULL,NULL,NULL,NULL,50.00,NULL),(55,17,'financing_repayment',NULL,1,NULL,NULL,10000.00,NULL),(56,17,'financing_repayment',NULL,1,NULL,NULL,5000.00,NULL),(57,17,'internal_business_repayment',NULL,NULL,NULL,1,25000.00,NULL),(58,17,'savings',4,NULL,NULL,NULL,9950.00,NULL),(65,19,'feasibility_levy',NULL,NULL,NULL,NULL,50.00,NULL),(66,19,'development_levy',NULL,NULL,2,NULL,300.00,NULL),(67,19,'development_levy',NULL,NULL,5,NULL,300.00,NULL),(68,19,'registration_fee',NULL,NULL,NULL,NULL,1000.00,2),(69,19,'bylaw_fee',NULL,NULL,NULL,NULL,500.00,5),(70,19,'passbook_fee',NULL,NULL,NULL,NULL,500.00,8),(71,19,'shares',2,NULL,NULL,NULL,20000.00,NULL),(72,19,'target_savings',3,NULL,NULL,NULL,50000.00,NULL),(73,19,'savings',1,NULL,NULL,NULL,127350.00,NULL),(74,20,'feasibility_levy',NULL,NULL,NULL,NULL,50.00,NULL),(75,20,'development_levy',NULL,NULL,1,NULL,300.00,NULL),(77,20,'registration_fee',NULL,NULL,NULL,NULL,1000.00,1),(78,20,'bylaw_fee',NULL,NULL,NULL,NULL,500.00,4),(79,20,'passbook_fee',NULL,NULL,NULL,NULL,500.00,7),(80,20,'shares',9,NULL,NULL,NULL,20000.00,NULL),(81,20,'target_savings',8,NULL,NULL,NULL,50000.00,NULL),(82,20,'savings',7,NULL,NULL,NULL,427650.00,NULL),(83,21,'target_savings',8,NULL,NULL,NULL,10000.00,NULL),(84,21,'savings',7,NULL,NULL,NULL,150000.00,NULL),(85,22,'savings',7,NULL,NULL,NULL,5000.00,NULL),(86,23,'savings',1,NULL,NULL,NULL,1000000.00,NULL);
/*!40000 ALTER TABLE `receipt_allocations` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `receipts`
--

DROP TABLE IF EXISTS `receipts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `receipts` (
  `receipt_id` bigint NOT NULL AUTO_INCREMENT,
  `receipt_no` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `member_id` bigint DEFAULT NULL,
  `receipt_date` datetime NOT NULL,
  `payment_method_id` int NOT NULL,
  `bank_account_id` int DEFAULT NULL,
  `amount` decimal(18,2) NOT NULL,
  `external_reference` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `purpose` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('pending','confirmed','posted','reversed','cancelled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `journal_id` bigint DEFAULT NULL,
  `created_by` bigint NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `reversed_at` datetime DEFAULT NULL,
  `reversed_by` bigint DEFAULT NULL,
  `reversal_reason` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reversal_journal_id` bigint DEFAULT NULL,
  PRIMARY KEY (`receipt_id`),
  UNIQUE KEY `receipt_no` (`receipt_no`),
  KEY `fk_receipt_member` (`member_id`),
  KEY `fk_receipt_method` (`payment_method_id`),
  KEY `fk_receipt_bank` (`bank_account_id`),
  KEY `fk_receipt_journal` (`journal_id`),
  KEY `fk_receipt_created_by` (`created_by`),
  KEY `fk_receipt_reversed_by` (`reversed_by`),
  KEY `fk_receipt_reversal_journal` (`reversal_journal_id`),
  CONSTRAINT `fk_receipt_bank` FOREIGN KEY (`bank_account_id`) REFERENCES `bank_accounts` (`bank_account_id`),
  CONSTRAINT `fk_receipt_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `fk_receipt_journal` FOREIGN KEY (`journal_id`) REFERENCES `journal_entries` (`journal_id`),
  CONSTRAINT `fk_receipt_member` FOREIGN KEY (`member_id`) REFERENCES `members` (`member_id`),
  CONSTRAINT `fk_receipt_method` FOREIGN KEY (`payment_method_id`) REFERENCES `payment_methods` (`payment_method_id`),
  CONSTRAINT `fk_receipt_reversal_journal` FOREIGN KEY (`reversal_journal_id`) REFERENCES `journal_entries` (`journal_id`),
  CONSTRAINT `fk_receipt_reversed_by` FOREIGN KEY (`reversed_by`) REFERENCES `users` (`user_id`),
  CONSTRAINT `chk_receipt_amount` CHECK ((`amount` > 0))
) ENGINE=InnoDB AUTO_INCREMENT=24 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `receipts`
--

LOCK TABLES `receipts` WRITE;
/*!40000 ALTER TABLE `receipts` DISABLE KEYS */;
INSERT INTO `receipts` VALUES (1,'RCP-1786536096057-1',3,'2026-09-01 00:00:00',1,NULL,25000.00,'CASH-TEST-001','Interest-free loan repayment','posted',2,1,'2026-08-12 12:01:36',NULL,NULL,NULL,NULL),(2,'RCP-1786653565733-3',3,'2026-08-13 00:00:00',2,2,50000.00,'NIP-TEST-0001','Member payment - automatic allocation','posted',4,1,'2026-08-13 20:39:25',NULL,NULL,NULL,NULL),(3,'RCP-1786654449284-3',3,'2026-08-13 00:00:00',2,2,50000.00,'NIP-TEST-0002','Member payment - automatic allocation','posted',5,1,'2026-08-13 20:54:09',NULL,NULL,NULL,NULL),(4,'RCP-1786654867399-3',3,'2026-08-13 00:00:00',2,2,50000.00,'NIP-TEST-LOAN-001','Member payment - automatic allocation','posted',6,1,'2026-08-13 21:01:07',NULL,NULL,NULL,NULL),(5,'RCP-1786655219226-3',3,'2026-10-01 00:00:00',2,2,50000.00,'NIP-TEST-LOAN-002','Member payment - automatic allocation','posted',7,1,'2026-08-13 21:06:59',NULL,NULL,NULL,NULL),(6,'RCP-1786800642093-3',3,'2026-10-05 00:00:00',2,2,60000.00,'NIP-EXTRA-LOAN-001','Member payment - automatic allocation','posted',8,1,'2026-08-15 13:30:42',NULL,NULL,NULL,NULL),(7,'RCP-1786802916338-3',3,'2026-10-10 00:00:00',2,2,70000.00,'NIP-SAME-PERIOD-002','Member payment - automatic allocation','posted',9,1,'2026-08-15 14:08:36',NULL,NULL,NULL,NULL),(8,'RCP-1786803588620-3',3,'2026-10-10 00:00:00',2,2,70000.00,'NIP-SAME-PERIOD-002','Member payment - automatic allocation','reversed',10,1,'2026-08-15 14:19:48','2026-08-16 12:25:40',1,'Duplicate test transaction',14),(9,'RCP-1786808638194-3',3,'2026-10-10 00:00:00',2,2,70000.00,'NIP-SAME-PERIOD-002','Member payment - automatic allocation','posted',11,1,'2026-08-15 15:43:58',NULL,NULL,NULL,NULL),(10,'RCP-1786808727939-3',3,'2026-10-10 00:00:00',2,2,70000.00,'NIP-SAME-PERIOD-002','Member payment - automatic allocation','posted',12,1,'2026-08-15 15:45:28',NULL,NULL,NULL,NULL),(11,'RCP-1786810792078-3',3,'2026-10-15 00:00:00',2,2,90000.00,'NIP-BUSINESS-PREPAY-001','Member payment - automatic allocation','posted',13,1,'2026-08-15 16:19:52',NULL,NULL,NULL,NULL),(12,'RCP-1786883006694-3',3,'2026-10-18 00:00:00',2,2,1000.00,'NIP-DEVLEVY-TEST-001','Member payment - automatic allocation','posted',16,1,'2026-08-16 12:23:26',NULL,NULL,NULL,NULL),(17,'RCP-1786915632214-3',3,'2026-08-16 00:00:00',2,3,50000.00,'transfer','Member payment - automatic allocation','posted',21,1,'2026-08-16 21:27:12',NULL,NULL,NULL,NULL),(19,'RCP-1786916227417-2',2,'2026-08-16 00:00:00',2,3,200000.00,'transfer1','Member payment - automatic allocation','posted',23,1,'2026-08-16 21:37:07',NULL,NULL,NULL,NULL),(20,'RCP-1786916347726-1',1,'2026-08-16 00:00:00',2,3,500000.00,'trans','Member payment - automatic allocation','posted',24,1,'2026-08-16 21:39:07',NULL,NULL,NULL,NULL),(21,'RCP-1786987746633-1',1,'2026-08-17 00:00:00',2,2,160000.00,'july','Member payment - automatic allocation','posted',25,1,'2026-08-17 17:29:06',NULL,NULL,NULL,NULL),(22,'RCP-1787004077313-1',1,'2026-08-18 00:00:00',2,2,5000.00,'jul','Member payment - automatic allocation','posted',26,1,'2026-08-17 22:01:17',NULL,NULL,NULL,NULL),(23,'RCP-1787066523701-2',2,'2026-08-18 00:00:00',2,3,1000000.00,'ok','Member payment - automatic allocation','posted',27,1,'2026-08-18 15:22:03',NULL,NULL,NULL,NULL);
/*!40000 ALTER TABLE `receipts` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `role_permissions`
--

DROP TABLE IF EXISTS `role_permissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `role_permissions` (
  `role_id` int NOT NULL,
  `permission_id` int NOT NULL,
  PRIMARY KEY (`role_id`,`permission_id`),
  KEY `fk_role_perm_permission` (`permission_id`),
  CONSTRAINT `fk_role_perm_permission` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`permission_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_role_perm_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`role_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `role_permissions`
--

LOCK TABLES `role_permissions` WRITE;
/*!40000 ALTER TABLE `role_permissions` DISABLE KEYS */;
INSERT INTO `role_permissions` VALUES (7,1),(7,2),(7,3),(7,4),(7,5),(7,6),(7,7),(7,8),(7,9),(7,10),(7,11),(7,12),(7,13),(7,14),(7,15),(7,16),(7,17),(7,18),(7,19),(7,20),(7,21),(7,22),(7,23),(7,24),(7,25),(7,26),(7,27),(7,28),(7,29),(7,30),(7,31),(7,32);
/*!40000 ALTER TABLE `role_permissions` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `roles`
--

DROP TABLE IF EXISTS `roles`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `roles` (
  `role_id` int NOT NULL AUTO_INCREMENT,
  `role_name` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`role_id`),
  UNIQUE KEY `role_name` (`role_name`)
) ENGINE=InnoDB AUTO_INCREMENT=15 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `roles`
--

LOCK TABLES `roles` WRITE;
/*!40000 ALTER TABLE `roles` DISABLE KEYS */;
INSERT INTO `roles` VALUES (1,'super_admin','Full system administration'),(2,'manager','Management and approval functions'),(3,'accountant','Accounting, journal and financial reporting functions'),(4,'credit_officer','Financing origination and monitoring'),(5,'cashier','Receipt and payment processing'),(6,'auditor','Read-only audit and reporting access'),(7,'Super Administrator','Full system access'),(8,'Financing Officer','Financing applications and repayment management'),(9,'Member Officer','Member registration and account management');
/*!40000 ALTER TABLE `roles` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `system_settings`
--

DROP TABLE IF EXISTS `system_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `system_settings` (
  `setting_key` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `setting_value` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `data_type` enum('string','number','boolean','json','date') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'string',
  `description` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `updated_by` bigint DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`setting_key`),
  KEY `fk_setting_user` (`updated_by`),
  CONSTRAINT `fk_setting_user` FOREIGN KEY (`updated_by`) REFERENCES `users` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `system_settings`
--

LOCK TABLES `system_settings` WRITE;
/*!40000 ALTER TABLE `system_settings` DISABLE KEYS */;
INSERT INTO `system_settings` VALUES ('bylaw_fee','500','number','One-time bylaw fee for new members',NULL,'2026-08-12 21:37:31'),('compassion_loan_max_amount','100000','number','Maximum amount permitted for a Compassion Loan',NULL,'2026-08-12 12:59:47'),('compassion_loan_max_months','5','number','Maximum repayment tenure for a Compassion Loan',NULL,'2026-08-12 12:59:47'),('compassion_loan_sla_hours','24','number','Target number of hours from submission to approval/disbursement',NULL,'2026-08-12 12:59:47'),('currency','NGN','string','Default operating currency',NULL,'2026-08-11 21:56:24'),('currency_symbol','₦','string','Currency symbol',NULL,'2026-08-12 10:50:08'),('development_levy_monthly','300','number','Monthly development levy charged to every active member',NULL,'2026-08-12 19:47:23'),('external_business_max_months','5','number','Maximum repayment tenure for external customer business',NULL,'2026-08-12 10:45:36'),('external_business_profit_percent','10','number','Default profit percentage on external business transactions',NULL,'2026-08-12 10:45:36'),('feasibility_levy','50','number','Feasibility levy collected when a qualifying member payment is made',NULL,'2026-08-12 19:47:23'),('financial_year_start_month','1','number','Starting month of the financial year',NULL,'2026-08-11 21:56:24'),('internal_business_max_months','10','number','Maximum repayment tenure for internal member business',NULL,'2026-08-12 10:45:36'),('internal_business_profit_percent','10','number','Default profit percentage on internal business transactions',NULL,'2026-08-12 10:45:36'),('loan_savings_multiplier','2','number','Maximum normal interest-free loan principal as a multiple of eligible member savings',NULL,'2026-08-12 15:58:22'),('member_loan_max_months','18','number','Maximum repayment tenure for interest-free member loans',NULL,'2026-08-12 10:45:36'),('organization_name','NIS Al-Ameen Interest-Free Multipurpose Cooperative Society','string','Official name of the cooperative',NULL,'2026-08-12 10:45:36'),('passbook_fee','500','number','One-time passbook fee for new members',NULL,'2026-08-12 21:37:31'),('registration_fee','1000','number','One-time registration fee for new members',NULL,'2026-08-12 21:37:31'),('require_transaction_approval','true','boolean','Whether controlled transactions require approval',NULL,'2026-08-11 21:56:24'),('salary_repayment_cap_percent','80','number','Maximum combined monthly salary-backed repayment obligation as percentage of monthly salary',NULL,'2026-08-12 15:58:22'),('share_capital_required','20000','number','Required and maximum Share Capital contribution per member',NULL,'2026-08-12 21:37:31');
/*!40000 ALTER TABLE `system_settings` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `user_roles`
--

DROP TABLE IF EXISTS `user_roles`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `user_roles` (
  `user_id` bigint NOT NULL,
  `role_id` int NOT NULL,
  PRIMARY KEY (`user_id`,`role_id`),
  KEY `fk_user_role_role` (`role_id`),
  CONSTRAINT `fk_user_role_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`role_id`) ON DELETE CASCADE,
  CONSTRAINT `fk_user_role_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `user_roles`
--

LOCK TABLES `user_roles` WRITE;
/*!40000 ALTER TABLE `user_roles` DISABLE KEYS */;
INSERT INTO `user_roles` VALUES (1,7);
/*!40000 ALTER TABLE `user_roles` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Table structure for table `users`
--

DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `user_id` bigint NOT NULL AUTO_INCREMENT,
  `branch_id` int DEFAULT NULL,
  `username` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `password_hash` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `full_name` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('active','locked','disabled') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `last_login_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `email` (`email`),
  KEY `fk_user_branch` (`branch_id`),
  CONSTRAINT `fk_user_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`branch_id`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Dumping data for table `users`
--

LOCK TABLES `users` WRITE;
/*!40000 ALTER TABLE `users` DISABLE KEYS */;
INSERT INTO `users` VALUES (1,NULL,'admin','admin@cooperative.local','$2b$12$rTXiq2szA4rwMxbdyAREzOm.Zs9g1qjMlcz.wamViKXLLqttXrxxi','System Administrator','active','2026-08-23 22:27:38','2026-08-11 23:05:51','2026-08-23 21:27:38');
/*!40000 ALTER TABLE `users` ENABLE KEYS */;
UNLOCK TABLES;

--
-- Temporary view structure for view `v_financing_balances`
--

DROP TABLE IF EXISTS `v_financing_balances`;
/*!50001 DROP VIEW IF EXISTS `v_financing_balances`*/;
SET @saved_cs_client     = @@character_set_client;
/*!50503 SET character_set_client = utf8mb4 */;
/*!50001 CREATE VIEW `v_financing_balances` AS SELECT 
 1 AS `financing_id`,
 1 AS `financing_no`,
 1 AS `member_id`,
 1 AS `total_repayable`,
 1 AS `total_paid`,
 1 AS `outstanding_balance`*/;
SET character_set_client = @saved_cs_client;

--
-- Temporary view structure for view `v_member_account_balances`
--

DROP TABLE IF EXISTS `v_member_account_balances`;
/*!50001 DROP VIEW IF EXISTS `v_member_account_balances`*/;
SET @saved_cs_client     = @@character_set_client;
/*!50503 SET character_set_client = utf8mb4 */;
/*!50001 CREATE VIEW `v_member_account_balances` AS SELECT 
 1 AS `member_account_id`,
 1 AS `member_id`,
 1 AS `account_no`,
 1 AS `account_type_code`,
 1 AS `account_type_name`,
 1 AS `balance`*/;
SET character_set_client = @saved_cs_client;

--
-- Temporary view structure for view `v_trial_balance`
--

DROP TABLE IF EXISTS `v_trial_balance`;
/*!50001 DROP VIEW IF EXISTS `v_trial_balance`*/;
SET @saved_cs_client     = @@character_set_client;
/*!50503 SET character_set_client = utf8mb4 */;
/*!50001 CREATE VIEW `v_trial_balance` AS SELECT 
 1 AS `account_id`,
 1 AS `account_code`,
 1 AS `account_name`,
 1 AS `account_type`,
 1 AS `total_debit`,
 1 AS `total_credit`,
 1 AS `net_balance`*/;
SET character_set_client = @saved_cs_client;

--
-- Dumping events for database 'cooperative_db'
--

--
-- Dumping routines for database 'cooperative_db'
--
/*!50003 DROP PROCEDURE IF EXISTS `sp_post_journal` */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_0900_ai_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION' */ ;
DELIMITER ;;
CREATE DEFINER=`root`@`localhost` PROCEDURE `sp_post_journal`(IN p_journal_id BIGINT, IN p_user_id BIGINT)
BEGIN
    DECLARE v_debit DECIMAL(18,2) DEFAULT 0;
    DECLARE v_credit DECIMAL(18,2) DEFAULT 0;
    DECLARE v_status VARCHAR(20);

    SELECT status INTO v_status
    FROM journal_entries
    WHERE journal_id = p_journal_id
    FOR UPDATE;

    IF v_status IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Journal entry not found';
    END IF;

    IF v_status NOT IN ('draft','approved') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only draft or approved journals can be posted';
    END IF;

    SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0)
      INTO v_debit, v_credit
    FROM journal_line_items
    WHERE journal_id = p_journal_id;

    IF v_debit <= 0 OR v_credit <= 0 OR v_debit <> v_credit THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Journal is not balanced';
    END IF;

    UPDATE journal_entries
       SET status = 'posted', posted_by = p_user_id, posted_at = NOW()
     WHERE journal_id = p_journal_id;
END ;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;

--
-- Final view structure for view `v_financing_balances`
--

/*!50001 DROP VIEW IF EXISTS `v_financing_balances`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = utf8mb4 */;
/*!50001 SET character_set_results     = utf8mb4 */;
/*!50001 SET collation_connection      = utf8mb4_0900_ai_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013 DEFINER=`root`@`localhost` SQL SECURITY DEFINER */
/*!50001 VIEW `v_financing_balances` AS select `fa`.`financing_id` AS `financing_id`,`fa`.`financing_no` AS `financing_no`,`fa`.`member_id` AS `member_id`,`fa`.`total_repayable` AS `total_repayable`,coalesce(sum(`ip`.`amount`),0) AS `total_paid`,(`fa`.`total_repayable` - coalesce(sum(`ip`.`amount`),0)) AS `outstanding_balance` from ((`financing_accounts` `fa` left join `financing_installments` `fi` on((`fi`.`financing_id` = `fa`.`financing_id`))) left join `installment_payments` `ip` on((`ip`.`installment_id` = `fi`.`installment_id`))) group by `fa`.`financing_id`,`fa`.`financing_no`,`fa`.`member_id`,`fa`.`total_repayable` */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;

--
-- Final view structure for view `v_member_account_balances`
--

/*!50001 DROP VIEW IF EXISTS `v_member_account_balances`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = utf8mb4 */;
/*!50001 SET character_set_results     = utf8mb4 */;
/*!50001 SET collation_connection      = utf8mb4_0900_ai_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013 DEFINER=`root`@`localhost` SQL SECURITY DEFINER */
/*!50001 VIEW `v_member_account_balances` AS select `ma`.`member_account_id` AS `member_account_id`,`ma`.`member_id` AS `member_id`,`ma`.`account_no` AS `account_no`,`mat`.`code` AS `account_type_code`,`mat`.`name` AS `account_type_name`,coalesce(sum((case when (`mle`.`direction` = 'credit') then `mle`.`amount` else -(`mle`.`amount`) end)),0) AS `balance` from ((`member_accounts` `ma` join `member_account_types` `mat` on((`mat`.`account_type_id` = `ma`.`account_type_id`))) left join `member_ledger_entries` `mle` on((`mle`.`member_account_id` = `ma`.`member_account_id`))) group by `ma`.`member_account_id`,`ma`.`member_id`,`ma`.`account_no`,`mat`.`code`,`mat`.`name` */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;

--
-- Final view structure for view `v_trial_balance`
--

/*!50001 DROP VIEW IF EXISTS `v_trial_balance`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = utf8mb4 */;
/*!50001 SET character_set_results     = utf8mb4 */;
/*!50001 SET collation_connection      = utf8mb4_0900_ai_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013 DEFINER=`root`@`localhost` SQL SECURITY DEFINER */
/*!50001 VIEW `v_trial_balance` AS select `coa`.`account_id` AS `account_id`,`coa`.`account_code` AS `account_code`,`coa`.`account_name` AS `account_name`,`coa`.`account_type` AS `account_type`,sum((case when (`je`.`status` = 'posted') then `jli`.`debit` else 0 end)) AS `total_debit`,sum((case when (`je`.`status` = 'posted') then `jli`.`credit` else 0 end)) AS `total_credit`,sum((case when (`je`.`status` = 'posted') then (`jli`.`debit` - `jli`.`credit`) else 0 end)) AS `net_balance` from ((`chart_of_accounts` `coa` left join `journal_line_items` `jli` on((`jli`.`account_id` = `coa`.`account_id`))) left join `journal_entries` `je` on((`je`.`journal_id` = `jli`.`journal_id`))) group by `coa`.`account_id`,`coa`.`account_code`,`coa`.`account_name`,`coa`.`account_type` */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-08-23 22:47:01
